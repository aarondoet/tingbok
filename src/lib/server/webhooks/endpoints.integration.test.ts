/*
 * The endpoint service against PostgreSQL: creating (the secret is returned and sealed), refusing a
 * bad URL or event list, changing, rotating, deleting, the list's counts, and redelivery. Every change
 * writes its audit entry.
 */
import { NO_OUTBOUND_POLICY } from "#lib/server/http/outbound-policy.ts";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	auditLog,
	webhookDelivery,
	webhookEndpoint,
} from "../db/schema/index.ts";
import { uuidv7 } from "../db/uuid.ts";
import type { Jobs } from "../jobs/types.ts";
import { secretKeyOf, type WebhookBody } from "./deliver.ts";
import {
	createEndpoint,
	deleteEndpoint,
	type EndpointDeps,
	listDeliveries,
	listEndpoints,
	redeliver,
	rotateSecret,
	updateEndpoint,
	validEvents,
	WebhookEndpointError,
} from "./endpoints.ts";
import { openWebhookSecret } from "./secret.ts";
import { WEBHOOK_SECRET_PREFIX } from "./sign.ts";
import type { Resolver } from "../http/outbound-target.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const connection = connect(dbConnectionOptions(config.db), 4);
const db = connection.db;
afterAll(async () => {
	await connection.close();
});

const SETTINGS = new Uint8Array(32).fill(9);
const publicResolver: Resolver = async () => [
	{ address: "93.184.216.34", family: 4 },
];

function deps(overrides: Partial<EndpointDeps> = {}) {
	const clock = new FakeClock("2026-01-05T09:00:00Z");
	const enqueue = vi.fn<Jobs["enqueue"]>(async () => "job");
	const value: EndpointDeps & { jobs: Pick<Jobs, "enqueue"> } = {
		database: db,
		settingsKey: SETTINGS,
		policy: NO_OUTBOUND_POLICY,
		clock: clock.now,
		resolve: publicResolver,
		userId: "0194f0a0-0000-7000-8000-00000000aaaa",
		request: { ip: "203.0.113.5", userAgent: "test" } as never,
		jobs: { enqueue },
		...overrides,
	} as EndpointDeps & { jobs: Pick<Jobs, "enqueue"> };
	return { value, enqueue, clock };
}

const form = (
	overrides: Partial<{ url: string; events: string[]; enabled: boolean }> = {},
) => ({
	url: "https://hooks.example.org/in",
	events: ["protocol.created"],
	enabled: true,
	...overrides,
});

async function refusalOf(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (error) {
		return error instanceof WebhookEndpointError ? error.problem : error;
	}
	return "accepted";
}

beforeEach(async () => {
	await db.delete(webhookDelivery);
	await db.delete(webhookEndpoint);
	await db.delete(auditLog);
});

describe("the event list of an endpoint", () => {
	it("sorts and de-duplicates the events, and refuses an empty or an unknown list", () => {
		expect(
			validEvents(["protocol.created", "agenda.locked", "protocol.created"]),
		).toEqual(["agenda.locked", "protocol.created"]);
		expect(() => validEvents([])).toThrow(WebhookEndpointError);
		expect(() => validEvents(["nope.nope"])).toThrow(/unknown-event/);
	});
});

describe("creating an endpoint", () => {
	it("stores the endpoint with its sealed secret, returns the secret once, and audits it", async () => {
		const { value } = deps();
		const created = await createEndpoint(value, form());

		expect(created.secret.startsWith(WEBHOOK_SECRET_PREFIX)).toBe(true);
		const row = await db.query.webhookEndpoint.findFirst({
			where: { id: created.id },
		});
		expect(row).toMatchObject({
			url: "https://hooks.example.org/in",
			events: ["protocol.created"],
			enabled: true,
		});
		expect(row!.secretSealed).not.toContain(created.secret);
		expect(
			openWebhookSecret(secretKeyOf(SETTINGS), created.id, row!.secretSealed),
		).toBe(created.secret);

		const audit = await db.query.auditLog.findFirst({
			where: { action: "core:webhook.created" },
		});
		expect(audit).toBeDefined();
		expect(JSON.stringify(audit)).not.toContain(created.secret);
		expect(JSON.stringify(audit)).toContain("hooks.example.org");
	});

	it("refuses a plain HTTP URL and a private target, and stores nothing", async () => {
		const { value } = deps();
		expect(
			await refusalOf(
				createEndpoint(value, form({ url: "http://hooks.example.org/" })),
			),
		).toBe("not-https");
		expect(
			await refusalOf(
				createEndpoint(
					deps({ resolve: async () => [{ address: "10.1.1.1", family: 4 }] })
						.value,
					form(),
				),
			),
		).toBe("private-address");
		expect(await db.query.webhookEndpoint.findMany()).toHaveLength(0);
	});

	it("refuses an event list that is empty or names an unknown event", async () => {
		const { value } = deps();
		expect(await refusalOf(createEndpoint(value, form({ events: [] })))).toBe(
			"no-events",
		);
		expect(
			await refusalOf(createEndpoint(value, form({ events: ["x.y"] }))),
		).toBe("unknown-event");
	});
});

describe("changing an endpoint", () => {
	it("changes its URL, events and switch, and checks a new URL", async () => {
		const { value } = deps();
		const created = await createEndpoint(value, form());
		await updateEndpoint(
			value,
			created.id,
			form({
				url: "https://other.example.org/x",
				events: ["agenda.locked"],
				enabled: false,
			}),
		);

		const row = await db.query.webhookEndpoint.findFirst({
			where: { id: created.id },
		});
		expect(row).toMatchObject({
			url: "https://other.example.org/x",
			events: ["agenda.locked"],
			enabled: false,
		});
		expect(
			await refusalOf(
				updateEndpoint(value, created.id, form({ url: "https://127.0.0.1/" })),
			),
		).toBe("private-address");
		expect(await refusalOf(updateEndpoint(value, uuidv7(), form()))).toBe(
			"not-found",
		);
	});

	it("rotates the secret: a new one is returned and sealed, and the old one no longer opens", async () => {
		const { value } = deps();
		const created = await createEndpoint(value, form());
		const before = await db.query.webhookEndpoint.findFirst({
			where: { id: created.id },
		});
		const secret = await rotateSecret(value, created.id);
		const after = await db.query.webhookEndpoint.findFirst({
			where: { id: created.id },
		});
		expect(secret).not.toBe(created.secret);
		expect(
			openWebhookSecret(secretKeyOf(SETTINGS), created.id, after!.secretSealed),
		).toBe(secret);
		expect(after!.secretSealed).not.toBe(before!.secretSealed);
		await expect(rotateSecret(value, uuidv7())).rejects.toThrow(/not-found/);
	});

	it("deletes an endpoint with its log, and refuses one that is not there", async () => {
		const { value } = deps();
		const created = await createEndpoint(value, form());
		await deleteEndpoint(value, created.id);
		expect(
			await db.query.webhookEndpoint.findFirst({ where: { id: created.id } }),
		).toBeUndefined();
		await expect(deleteEndpoint(value, created.id)).rejects.toThrow(
			/not-found/,
		);
	});
});

describe("the list, the log and redelivery", () => {
	it("counts an endpoint's dead and pending deliveries", async () => {
		const { value } = deps();
		const created = await createEndpoint(value, form());
		const body: WebhookBody = {
			id: uuidv7(),
			type: "protocol.created",
			at: "2026-01-05T09:00:00Z",
			data: {},
		};
		await db.insert(webhookDelivery).values([
			{
				endpointId: created.id,
				eventId: uuidv7(),
				eventName: "core:protocol.created",
				payload: body,
				state: "dead",
			},
			{
				endpointId: created.id,
				eventId: uuidv7(),
				eventName: "core:protocol.created",
				payload: body,
				state: "pending",
			},
			{
				endpointId: created.id,
				eventId: uuidv7(),
				eventName: "core:protocol.created",
				payload: body,
				state: "pending",
			},
		]);
		const [summary] = (await listEndpoints(db)).filter(
			(row) => row.id === created.id,
		);
		expect(summary).toMatchObject({
			deadCount: 1,
			pendingCount: 2,
			events: ["protocol.created"],
		});
	});

	it("lists the newest deliveries with their type, and redelivers one that is not pending", async () => {
		const { value, enqueue } = deps();
		const created = await createEndpoint(value, form());
		const dead = uuidv7();
		const body: WebhookBody = {
			id: dead,
			type: "protocol.created",
			at: "2026-01-05T09:00:00Z",
			data: {},
		};
		const [row] = await db
			.insert(webhookDelivery)
			.values({
				endpointId: created.id,
				eventId: dead,
				eventName: "core:protocol.created",
				payload: body,
				state: "dead",
				attempts: 8,
				lastError: "x",
			})
			.returning({ id: webhookDelivery.id });

		const log = await listDeliveries(db, created.id);
		expect(log).toHaveLength(1);
		expect(log[0]).toMatchObject({
			type: "protocol.created",
			state: "dead",
			attempts: 8,
			lastError: "x",
		});

		expect(await redeliver(value, created.id, row!.id)).toBe(true);
		expect(enqueue).toHaveBeenCalledTimes(1);
		expect(await redeliver(value, created.id, row!.id)).toBe(false);
		const audits = await db.query.auditLog.findMany({
			where: { action: "core:webhook.redelivered" },
		});
		expect(audits).toHaveLength(1);
		const state = await db.query.webhookDelivery.findFirst({
			where: { id: row!.id },
		});
		expect(state?.state).toBe("pending");
	});

	it("audits every change of an endpoint", async () => {
		const { value } = deps();
		const created = await createEndpoint(value, form());
		await updateEndpoint(value, created.id, form({ enabled: false }));
		await rotateSecret(value, created.id);
		await deleteEndpoint(value, created.id);
		const actions = (await db.query.auditLog.findMany()).map(
			(row) => row.action,
		);
		expect(actions).toEqual(
			expect.arrayContaining([
				"core:webhook.created",
				"core:webhook.updated",
				"core:webhook.secret-rotated",
				"core:webhook.deleted",
			]),
		);
	});
});

describe("a target without a resolver", () => {
	it("checks a literal public address without a lookup", async () => {
		const { value } = deps({ resolve: undefined });
		expect(
			await refusalOf(
				createEndpoint(value, form({ url: "https://93.184.216.34/in" })),
			),
		).toBe("accepted");
	});
});
