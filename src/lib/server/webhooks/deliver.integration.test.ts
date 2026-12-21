/*
 * The webhook logic against PostgreSQL: the fan-out, the delivery attempts with their signature,
 * the veto, the refusal of a private target, the redelivery and the purge. The queue is a recorder.
 */
import {
	NO_OUTBOUND_POLICY,
	parseOutboundPolicy,
} from "#lib/server/http/outbound-policy.ts";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HookAbort } from "@tingbok/plugin-sdk";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { webhookDelivery, webhookEndpoint } from "../db/schema/index.ts";
import { uuidv7 } from "../db/uuid.ts";
import type { Jobs } from "../jobs/types.ts";
import { verifySignature } from "./sign.ts";
import { sealWebhookSecret } from "./secret.ts";
import {
	deliverOne,
	DELIVER_JOB,
	fanOut,
	purgeOld,
	redeliverOne,
	secretKeyOf,
	type WebhookDeps,
} from "./deliver.ts";
import { Temporal } from "#lib/time/temporal.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const connection = connect(dbConnectionOptions(config.db), 8);
const db = connection.db;
afterAll(async () => {
	await connection.close();
});

const SETTINGS_KEY = new Uint8Array(32).fill(7);
const SECRET = "whsec_test_secret";
const PUBLIC_ADDRESS = "93.184.216.34";

async function endpoint(
	events: string[],
	{ enabled = true, url = "https://receiver.example.org/in" } = {},
) {
	const id = uuidv7();
	await db.insert(webhookEndpoint).values({
		id,
		url,
		secretSealed: sealWebhookSecret(secretKeyOf(SETTINGS_KEY), id, SECRET),
		events,
		enabled,
	});
	return id;
}

const eventOf = (name: string, id = uuidv7()) => ({
	id,
	name,
	createdAt: Temporal.Instant.from("2026-01-05T09:00:00Z"),
});

const protocolFacts = {
	protocolId: "0194f0a0-0000-7000-8000-000000000001",
	typeId: "0194f0a0-0000-7000-8000-000000000002",
	title: "Board meeting, 2026-01-05",
	date: "2026-01-05",
	url: "https://example.org/protocols/board-2026-01-05",
};

function setup(overrides: Partial<WebhookDeps> = {}) {
	const clock = new FakeClock("2026-01-05T09:00:00Z");
	const enqueue = vi.fn<Jobs["enqueue"]>(async () => "job");
	const post = vi.fn(async () => ({ status: 204, snippet: "" }));
	const run = vi.fn(async () => undefined);
	const deps: WebhookDeps = {
		database: db,
		jobs: { enqueue },
		publicUrl: "https://example.org",
		hooks: { run } as unknown as WebhookDeps["hooks"],
		clock: clock.now,
		settingsKey: SETTINGS_KEY,
		policy: NO_OUTBOUND_POLICY,
		post,
		resolve: async () => [{ address: PUBLIC_ADDRESS, family: 4 }],
		...overrides,
	};
	return { deps, clock, enqueue, post, hooks: run };
}

async function pendingDelivery(
	endpointId: string,
	eventName = "core:protocol.created",
) {
	const event = eventOf(eventName);
	await fanOut(
		{
			database: db,
			jobs: { enqueue: vi.fn(async () => "j") },
			clock: () => event.createdAt,
		},
		event,
		protocolFacts,
	);
	const row = await db.query.webhookDelivery.findFirst({
		where: { endpointId, eventId: event.id },
	});
	return row!;
}

beforeEach(async () => {
	await db.delete(webhookDelivery);
	await db.delete(webhookEndpoint);
});

describe("the fan-out", () => {
	it("creates one delivery per enabled endpoint that subscribes to the event, and queues each job", async () => {
		const subscribed = await endpoint(["protocol.created"]);
		await endpoint(["agenda.locked"]);
		await endpoint(["protocol.created"], { enabled: false });
		const enqueue = vi.fn<Jobs["enqueue"]>(async () => "job");
		const event = eventOf("core:protocol.created");

		const created = await fanOut(
			{ database: db, jobs: { enqueue }, clock: () => event.createdAt },
			event,
			protocolFacts,
		);

		expect(created).toBe(1);
		const rows = await db.query.webhookDelivery.findMany();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			endpointId: subscribed,
			eventId: event.id,
			eventName: "core:protocol.created",
			state: "pending",
		});
		expect(rows[0]!.payload).toEqual({
			id: event.id,
			type: "protocol.created",
			at: "2026-01-05T09:00:00Z",
			data: protocolFacts,
		});
		expect(enqueue).toHaveBeenCalledTimes(1);
		expect(enqueue).toHaveBeenCalledWith(
			DELIVER_JOB,
			{ deliveryId: rows[0]!.id },
			expect.objectContaining({ singletonKey: rows[0]!.id }),
		);
	});

	it("creates nothing new when the same event is fanned out again (at least once)", async () => {
		await endpoint(["protocol.created"]);
		const enqueue = vi.fn<Jobs["enqueue"]>(async () => "job");
		const event = eventOf("core:protocol.created");
		const deps = {
			database: db,
			jobs: { enqueue },
			clock: () => event.createdAt,
		};
		expect(await fanOut(deps, event, protocolFacts)).toBe(1);
		expect(await fanOut(deps, event, protocolFacts)).toBe(0);
		expect(enqueue).toHaveBeenCalledTimes(1);
	});

	it("uses a plugin event's own name as its type", async () => {
		await endpoint(["builtin:todos/task-done"]);
		const event = eventOf("builtin:todos/task-done");
		expect(
			await fanOut(
				{
					database: db,
					jobs: { enqueue: vi.fn(async () => "j") },
					clock: () => event.createdAt,
				},
				event,
				{ taskId: "t1" },
			),
		).toBe(1);
		const [row] = await db.query.webhookDelivery.findMany();
		expect((row!.payload as { type: string }).type).toBe(
			"builtin:todos/task-done",
		);
	});
});

describe("a delivery attempt", () => {
	it("posts the signed body and marks the delivery delivered", async () => {
		const endpointId = await endpoint(["protocol.created"]);
		const row = await pendingDelivery(endpointId);
		const { deps, post, clock } = setup();

		expect(await deliverOne(deps, row.id, { attempt: 0, final: false })).toBe(
			"delivered",
		);

		expect(post).toHaveBeenCalledTimes(1);
		const [target, options] = post.mock.calls[0] as unknown as [
			{ address: string },
			{ headers: Record<string, string>; body: string },
		];
		expect(target.address).toBe(PUBLIC_ADDRESS);
		expect(options.headers["x-event-id"]).toBe(row.eventId);
		expect(options.headers["x-timestamp"]).toBe(
			String(Math.floor(clock.now().epochMilliseconds / 1000)),
		);
		expect(
			verifySignature({
				secret: SECRET,
				timestamp: options.headers["x-timestamp"]!,
				body: options.body,
				signature: options.headers["x-signature"]!,
				now: Math.floor(clock.now().epochMilliseconds / 1000),
			}),
		).toBe(true);
		expect(JSON.parse(options.body)).toMatchObject({
			id: row.eventId,
			type: "protocol.created",
		});

		const after = await db.query.webhookDelivery.findFirst({
			where: { id: row.id },
		});
		expect(after).toMatchObject({
			state: "delivered",
			lastStatus: 204,
			attempts: 1,
			lastError: null,
		});
		expect(after!.deliveredAt).not.toBeNull();
	});

	it("skips a delivery that is no longer pending, without posting", async () => {
		const endpointId = await endpoint(["protocol.created"]);
		const row = await pendingDelivery(endpointId);
		const { deps, post } = setup();
		await deliverOne(deps, row.id, { attempt: 0, final: false });
		post.mockClear();
		expect(await deliverOne(deps, row.id, { attempt: 1, final: false })).toBe(
			"skipped",
		);
		expect(post).not.toHaveBeenCalled();
		expect(await deliverOne(deps, uuidv7(), { attempt: 0, final: false })).toBe(
			"skipped",
		);
	});

	it("records a receiver's refusal and rethrows so the job retries", async () => {
		const endpointId = await endpoint(["protocol.created"]);
		const row = await pendingDelivery(endpointId);
		const { deps } = setup({
			post: async () => ({ status: 500, snippet: "boom" }),
		});
		await expect(
			deliverOne(deps, row.id, { attempt: 0, final: false }),
		).rejects.toThrow("The receiver answered 500");
		const after = await db.query.webhookDelivery.findFirst({
			where: { id: row.id },
		});
		expect(after).toMatchObject({
			state: "pending",
			attempts: 1,
			lastStatus: null,
			lastError: "The receiver answered 500",
		});
	});

	it("marks the last attempt dead", async () => {
		const endpointId = await endpoint(["protocol.created"]);
		const row = await pendingDelivery(endpointId);
		const { deps } = setup({
			post: async () => {
				throw new Error("connection reset");
			},
		});
		await expect(
			deliverOne(deps, row.id, { attempt: 7, final: true }),
		).rejects.toThrow("connection reset");
		const after = await db.query.webhookDelivery.findFirst({
			where: { id: row.id },
		});
		expect(after).toMatchObject({
			state: "dead",
			lastError: "connection reset",
		});
	});

	it("refuses a target that resolves to a private address, unless private targets are allowed", async () => {
		const endpointId = await endpoint(["protocol.created"], {
			url: "https://internal.example.org/in",
		});
		const row = await pendingDelivery(endpointId);
		const privateDeps = setup({
			resolve: async () => [{ address: "10.0.0.7", family: 4 }],
		});
		await expect(
			deliverOne(privateDeps.deps, row.id, { attempt: 0, final: false }),
		).rejects.toThrow(/private-address/);
		expect(privateDeps.post).not.toHaveBeenCalled();

		const allowed = setup({
			policy: parseOutboundPolicy("*"),
			resolve: async () => [{ address: "10.0.0.7", family: 4 }],
		});
		expect(
			await deliverOne(allowed.deps, row.id, { attempt: 0, final: false }),
		).toBe("delivered");
		expect(allowed.post).toHaveBeenCalledTimes(1);
	});

	it("records a veto by a webhook.dispatch hook and does not post or retry", async () => {
		const endpointId = await endpoint(["protocol.created"]);
		const row = await pendingDelivery(endpointId);
		const { deps, post, hooks } = setup();
		hooks.mockRejectedValueOnce(
			new HookAbort({ key: "plugin.vetoed" } as never),
		);
		expect(await deliverOne(deps, row.id, { attempt: 0, final: false })).toBe(
			"vetoed",
		);
		expect(post).not.toHaveBeenCalled();
		const after = await db.query.webhookDelivery.findFirst({
			where: { id: row.id },
		});
		expect(after).toMatchObject({
			state: "vetoed",
			lastError: "plugin.vetoed",
		});
	});

	it("passes the endpoint and the event type to the webhook.dispatch hook", async () => {
		const endpointId = await endpoint(["protocol.created"]);
		const row = await pendingDelivery(endpointId);
		const { deps, hooks } = setup();
		await deliverOne(deps, row.id, { attempt: 0, final: false });
		expect(hooks).toHaveBeenCalledWith("webhook.dispatch", {
			event: "protocol.created",
			webhookId: endpointId,
		});
	});

	it("lets a hook failure that is not a veto propagate, so the job retries", async () => {
		const endpointId = await endpoint(["protocol.created"]);
		const row = await pendingDelivery(endpointId);
		const { deps, hooks } = setup();
		hooks.mockRejectedValueOnce(new Error("hook crashed"));
		await expect(
			deliverOne(deps, row.id, { attempt: 0, final: false }),
		).rejects.toThrow("hook crashed");
	});
});

describe("redelivery and the purge", () => {
	it("puts a dead delivery back to pending with a fresh count, and queues its job", async () => {
		const endpointId = await endpoint(["protocol.created"]);
		const row = await pendingDelivery(endpointId);
		await db
			.update(webhookDelivery)
			.set({ state: "dead", attempts: 8, lastError: "x" })
			.where((await import("drizzle-orm")).eq(webhookDelivery.id, row.id));
		const enqueue = vi.fn<Jobs["enqueue"]>(async () => "job");
		const clock = new FakeClock("2026-01-06T00:00:00Z");

		expect(
			await redeliverOne(
				{ database: db, jobs: { enqueue }, clock: clock.now },
				row.id,
			),
		).toBe(true);

		const after = await db.query.webhookDelivery.findFirst({
			where: { id: row.id },
		});
		expect(after).toMatchObject({
			state: "pending",
			attempts: 0,
			lastError: null,
		});
		expect(enqueue).toHaveBeenCalledWith(
			DELIVER_JOB,
			{ deliveryId: row.id },
			expect.anything(),
		);
	});

	it("refuses to redeliver a pending delivery, an unknown one, or one of another endpoint", async () => {
		const endpointId = await endpoint(["protocol.created"]);
		const row = await pendingDelivery(endpointId);
		const enqueue = vi.fn<Jobs["enqueue"]>(async () => "job");
		const deps = {
			database: db,
			jobs: { enqueue },
			clock: new FakeClock().now,
		};
		expect(await redeliverOne(deps, row.id)).toBe(false);
		expect(await redeliverOne(deps, uuidv7())).toBe(false);
		await db
			.update(webhookDelivery)
			.set({ state: "delivered", deliveredAt: new FakeClock().now() })
			.where((await import("drizzle-orm")).eq(webhookDelivery.id, row.id));
		expect(await redeliverOne(deps, row.id, uuidv7())).toBe(false);
		expect(enqueue).not.toHaveBeenCalled();
	});

	it("removes deliveries older than the retention and keeps the rest", async () => {
		const endpointId = await endpoint([
			"protocol.created",
			"protocol.published",
		]);
		const old = await pendingDelivery(endpointId, "core:protocol.created");
		await db
			.update(webhookDelivery)
			.set({ createdAt: Temporal.Now.instant().subtract({ hours: 91 * 24 }) })
			.where((await import("drizzle-orm")).eq(webhookDelivery.id, old.id));
		const recent = await pendingDelivery(endpointId, "core:protocol.published");
		expect(recent.eventName).toBe("core:protocol.published");

		expect(await purgeOld(db, () => Temporal.Now.instant())).toBe(1);
		const left = await db.query.webhookDelivery.findMany();
		expect(left.map((row) => row.id)).toEqual([recent.id]);
	});
});

describe("the attempts without an injected sender", () => {
	it("sends with the production sender, and records a refused connection", async () => {
		const endpointId = await endpoint(["protocol.created"], {
			url: "https://127.0.0.1:1/in",
		});
		const row = await pendingDelivery(endpointId);
		const { deps } = setup({
			post: undefined,
			policy: parseOutboundPolicy("*"),
		});
		await expect(
			deliverOne(deps, row.id, { attempt: 0, final: false }),
		).rejects.toThrow(/ECONNREFUSED/);
		const after = await db.query.webhookDelivery.findFirst({
			where: { id: row.id },
		});
		expect(after).toMatchObject({ state: "pending", attempts: 1 });
		expect(after?.lastError).toMatch(/ECONNREFUSED/);
	});

	it("records a failure that is not an Error as its text", async () => {
		const endpointId = await endpoint(["protocol.created"]);
		const row = await pendingDelivery(endpointId);
		const { deps } = setup({
			post: async () => {
				throw "a plain failure";
			},
		});
		await expect(
			deliverOne(deps, row.id, { attempt: 0, final: false }),
		).rejects.toBe("a plain failure");
		const after = await db.query.webhookDelivery.findFirst({
			where: { id: row.id },
		});
		expect(after?.lastError).toBe("a plain failure");
	});
});

describe("the target without a resolver", () => {
	it("sends to a literal public address without a lookup", async () => {
		const endpointId = await endpoint(["protocol.created"], {
			url: "https://93.184.216.34/in",
		});
		const row = await pendingDelivery(endpointId);
		const { deps, post } = setup({ resolve: undefined });
		expect(await deliverOne(deps, row.id, { attempt: 0, final: false })).toBe(
			"delivered",
		);
		expect(post).toHaveBeenCalledWith(
			expect.objectContaining({ address: "93.184.216.34" }),
			expect.anything(),
		);
	});
});
