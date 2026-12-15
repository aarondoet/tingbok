/*
 * Webhooks on two instances of one database (§10.7, §3.5). Each instance has its own connection, as an
 * instance does. The fan-out of an event runs on both at once and creates one delivery per endpoint; a
 * delivery is redelivered once, however many administrators ask; and the purge of one instance leaves
 * the pending deliveries of the other alone. The app's jobs are recorded here, since the queue is the
 * shared state these checks are about.
 */
import { afterAll, expect, it, vi } from "vitest";
import { configFor } from "../helpers/db.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { FakeClock } from "../helpers/clock.ts";
import { dbConnectionOptions } from "../../src/lib/server/config.ts";
import { connect } from "../../src/lib/server/db/client.ts";
import { migrateDatabase } from "../../src/lib/server/db/migrate.ts";
import {
	webhookDelivery,
	webhookEndpoint,
} from "../../src/lib/server/db/schema/index.ts";
import { uuidv7 } from "../../src/lib/server/db/uuid.ts";
import {
	fanOut,
	purgeOld,
	redeliverOne,
} from "../../src/lib/server/webhooks/deliver.ts";
import { Temporal } from "../../src/lib/time/temporal.ts";
import type { Jobs } from "../../src/lib/server/jobs/types.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const instanceA = connect(dbConnectionOptions(config.db), 4);
const instanceB = connect(dbConnectionOptions(config.db), 4);
afterAll(async () => {
	await instanceA.close();
	await instanceB.close();
});

/** A job queue that records what it was asked to enqueue. */
function queue() {
	return { enqueue: vi.fn<Jobs["enqueue"]>(async () => "job") };
}

it("creates one delivery per endpoint when two instances fan the same event out at once", async () => {
	const endpointId = uuidv7();
	await instanceA.db.insert(webhookEndpoint).values({
		id: endpointId,
		url: "https://hooks.example.org/shared",
		secretSealed: "v1:unused:unused:unused",
		events: ["protocol.created"],
	});
	const event = {
		id: uuidv7(),
		name: "core:protocol.created",
		createdAt: Temporal.Now.instant(),
	};
	const data = {
		protocolId: uuidv7(),
		typeId: uuidv7(),
		title: "t",
		date: null,
		url: "https://example.org/p",
	};
	const clock = new FakeClock();

	const [a, b] = await Promise.all([
		fanOut(
			{ database: instanceA.db, jobs: queue(), clock: clock.now },
			event,
			data,
		),
		fanOut(
			{ database: instanceB.db, jobs: queue(), clock: clock.now },
			event,
			data,
		),
	]);

	// Together the two instances created exactly one delivery; the other found it there.
	expect(a + b).toBe(1);
	const rows = await instanceA.db.query.webhookDelivery.findMany({
		where: { endpointId },
	});
	expect(rows).toHaveLength(1);
});

it("redelivers a dead delivery once, however many instances are asked at the same time", async () => {
	const endpointId = uuidv7();
	await instanceA.db.insert(webhookEndpoint).values({
		id: endpointId,
		url: "https://hooks.example.org/dead",
		secretSealed: "v1:unused:unused:unused",
		events: ["protocol.created"],
	});
	const [dead] = await instanceA.db
		.insert(webhookDelivery)
		.values({
			endpointId,
			eventId: uuidv7(),
			eventName: "core:protocol.created",
			payload: {
				id: "e",
				type: "protocol.created",
				at: "2026-01-05T09:00:00Z",
				data: {},
			},
			state: "dead",
			attempts: 8,
		})
		.returning({ id: webhookDelivery.id });
	const clock = new FakeClock();

	const outcomes = await Promise.all([
		redeliverOne(
			{ database: instanceA.db, jobs: queue(), clock: clock.now },
			dead!.id,
			endpointId,
		),
		redeliverOne(
			{ database: instanceB.db, jobs: queue(), clock: clock.now },
			dead!.id,
			endpointId,
		),
	]);

	expect(outcomes.filter(Boolean)).toHaveLength(1);
	const row = await instanceA.db.query.webhookDelivery.findFirst({
		where: { id: dead!.id },
	});
	expect(row).toMatchObject({ state: "pending", attempts: 0 });
});

it("purges only the old deliveries, whichever instance runs the purge", async () => {
	const endpointId = uuidv7();
	await instanceA.db.insert(webhookEndpoint).values({
		id: endpointId,
		url: "https://hooks.example.org/purge",
		secretSealed: "v1:unused:unused:unused",
		events: ["protocol.created"],
	});
	const payload = {
		id: "e",
		type: "protocol.created",
		at: "2026-01-05T09:00:00Z",
		data: {},
	};
	const old = Temporal.Now.instant().subtract({ hours: 91 * 24 });
	await instanceA.db.insert(webhookDelivery).values([
		{
			endpointId,
			eventId: uuidv7(),
			eventName: "core:protocol.created",
			payload,
			state: "pending",
			createdAt: old,
		},
		{
			endpointId,
			eventId: uuidv7(),
			eventName: "core:protocol.created",
			payload,
			state: "pending",
		},
	]);

	expect(await purgeOld(instanceB.db, () => Temporal.Now.instant())).toBe(1);
	const left = await instanceA.db.query.webhookDelivery.findMany({
		where: { endpointId },
	});
	expect(left).toHaveLength(1);
	expect(left[0]!.state).toBe("pending");
});
