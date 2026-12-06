/**
 * The outbox's logic against PostgreSQL (SPEC §3.6 A3). The queue is a recorder here: what it was
 * asked to enqueue, and inside which transaction, is what the tests check. The real queue runs in
 * `jobs.integration.test.ts`.
 */
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { eventOutbox, outboxDelivery } from "../db/schema/index.ts";
import {
	cleanupOutbox,
	relayEvent,
	DELIVER_JOB,
	DISPATCH_BATCH,
	DISPATCH_JOB,
	dispatchEvents,
	deliverEvent,
	emitEvent,
	listDeadDeliveries,
	MAX_ERROR_LENGTH,
	redeliverDead,
	RETENTION_DAYS,
} from "./core.ts";
import { createHandlerRegistry } from "./registry.ts";
import type { OutboxHandler } from "./types.ts";
import type { Jobs } from "../jobs/types.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const instanceA = connect(dbConnectionOptions(config.db), 8);
const instanceB = connect(dbConnectionOptions(config.db), 8);
afterAll(async () => {
	await instanceA.close();
	await instanceB.close();
});

const START = "2026-01-05T09:00:00Z";

/** A queue that records enqueues (and what the transaction was). */
function recorder() {
	const enqueue = vi.fn<Jobs["enqueue"]>(async () => "job");
	return { enqueue };
}

function handlers(
	...specs: {
		name: string;
		events: string[];
		handle?: OutboxHandler["handle"];
	}[]
) {
	const registry = createHandlerRegistry();
	for (const spec of specs) {
		registry.register({ handle: async () => {}, ...spec });
	}
	return registry;
}

async function emitted(
	name: string,
	payload: unknown = {},
	jobs = recorder(),
): Promise<string> {
	return instanceA.db.transaction((tx) =>
		emitEvent(tx, { name, payload }, jobs),
	);
}

describe("emitEvent", () => {
	it("stores the event and enqueues the dispatcher in the same transaction", async () => {
		const jobs = recorder();
		const id = await emitted("test:emit.stored", { a: 1 }, jobs);
		const row = await instanceA.db.query.eventOutbox.findFirst({
			where: { id },
		});
		expect(row).toMatchObject({
			name: "test:emit.stored",
			payload: { a: 1 },
			dispatchedAt: null,
		});
		expect(jobs.enqueue).toHaveBeenCalledWith(
			DISPATCH_JOB,
			{},
			expect.objectContaining({
				singletonKey: "dispatch",
				tx: expect.anything(),
			}),
		);
	});

	it("leaves no event behind when the transaction rolls back", async () => {
		let id = "";
		await expect(
			instanceA.db.transaction(async (tx) => {
				id = await emitEvent(
					tx,
					{ name: "test:emit.rolledback", payload: {} },
					recorder(),
				);
				throw new Error("boom");
			}),
		).rejects.toThrow("boom");
		expect(
			await instanceA.db.query.eventOutbox.findFirst({ where: { id } }),
		).toBeUndefined();
	});

	it("rejects a malformed event name", async () => {
		await expect(emitted("NoNamespace")).rejects.toThrow(
			'Invalid outbox event name "NoNamespace"',
		);
	});
});

describe("dispatchEvents", () => {
	it("creates a delivery and a keyed job per handler and marks the event dispatched", async () => {
		const clock = new FakeClock(START);
		const jobs = recorder();
		const id = await emitted("test:dispatch.fan", {});
		const registry = handlers(
			{ name: "test:fan-a", events: ["test:dispatch.fan"] },
			{ name: "test:fan-b", events: ["test:dispatch.fan"] },
			{ name: "test:fan-other", events: ["test:dispatch.other"] },
		);
		await dispatchEvents({
			database: instanceA.db,
			handlers: registry,
			jobs,
			clock: clock.now,
		});
		const deliveries = await instanceA.db.query.outboxDelivery.findMany({
			where: { eventId: id },
		});
		expect(deliveries.map((d) => d.handler).toSorted()).toEqual([
			"test:fan-a",
			"test:fan-b",
		]);
		for (const delivery of deliveries) {
			expect(jobs.enqueue).toHaveBeenCalledWith(
				DELIVER_JOB,
				{ deliveryId: delivery.id },
				expect.objectContaining({ singletonKey: delivery.id }),
			);
		}
		const event = await instanceA.db.query.eventOutbox.findFirst({
			where: { id },
		});
		expect(event!.dispatchedAt!.toString()).toBe("2026-01-05T09:00:00Z");
	});

	it("marks an event without handlers dispatched and dispatches nothing twice", async () => {
		const jobs = recorder();
		const id = await emitted("test:dispatch.nobody");
		const deps = {
			database: instanceA.db,
			handlers: handlers(),
			jobs,
			clock: new FakeClock(START).now,
		};
		await dispatchEvents(deps);
		expect(
			(await instanceA.db.query.eventOutbox.findFirst({ where: { id } }))!
				.dispatchedAt,
		).not.toBeNull();
		expect(await dispatchEvents(deps)).toBe(0);
	});

	it("claims events in batches until none are left", async () => {
		const count = DISPATCH_BATCH + 5;
		await instanceA.db.insert(eventOutbox).values(
			Array.from({ length: count }, () => ({
				name: "test:dispatch.batch",
				payload: {},
			})),
		);
		const dispatched = await dispatchEvents({
			database: instanceA.db,
			handlers: handlers(),
			jobs: recorder(),
			clock: new FakeClock(START).now,
		});
		expect(dispatched).toBeGreaterThanOrEqual(count);
	});

	it("gives every event to exactly one of two concurrent dispatchers", async () => {
		const ids = await Promise.all(
			Array.from({ length: 30 }, () => emitted("test:dispatch.race")),
		);
		const registry = handlers({
			name: "test:race",
			events: ["test:dispatch.race"],
		});
		const clock = new FakeClock(START);
		const results = await Promise.all(
			[instanceA, instanceB, instanceA, instanceB].map(({ db }) =>
				dispatchEvents({
					database: db,
					handlers: registry,
					jobs: recorder(),
					clock: clock.now,
				}),
			),
		);
		expect(results.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(30);
		const deliveries = await instanceA.db.query.outboxDelivery.findMany({
			where: { handler: "test:race" },
		});
		expect(deliveries.map((d) => d.eventId).toSorted()).toEqual(ids.toSorted());
	});
});

/** An event with one pending delivery of `handler`. */
async function pendingDelivery(handler: string, name = "test:deliver.x") {
	const id = await emitted(name, { n: 7 });
	const [delivery] = await instanceA.db
		.insert(outboxDelivery)
		.values({ eventId: id, handler })
		.returning();
	return { eventId: id, delivery: delivery! };
}

describe("deliverEvent", () => {
	it("runs the handler with the event and marks the delivery delivered", async () => {
		const clock = new FakeClock(START);
		const seen: unknown[] = [];
		const registry = handlers({
			name: "test:ok",
			events: ["test:deliver.x"],
			handle: async (event: unknown) => {
				seen.push(event);
			},
		});
		const { eventId, delivery } = await pendingDelivery("test:ok");
		await deliverEvent(
			{ database: instanceA.db, handlers: registry, clock: clock.now },
			delivery.id,
			{ attempt: 0, final: false },
		);
		expect(seen).toEqual([
			expect.objectContaining({
				id: eventId,
				name: "test:deliver.x",
				payload: { n: 7 },
			}),
		]);
		const row = await instanceA.db.query.outboxDelivery.findFirst({
			where: { id: delivery.id },
		});
		expect(row).toMatchObject({ state: "delivered", attempts: 0 });
		expect(row!.deliveredAt!.toString()).toBe("2026-01-05T09:00:00Z");
	});

	it("skips a delivery that is delivered, dead or gone", async () => {
		const handle = vi.fn(async () => {});
		const registry = handlers({
			name: "test:skip",
			events: ["test:deliver.x"],
			handle: handle,
		});
		const deps = {
			database: instanceA.db,
			handlers: registry,
			clock: new FakeClock(START).now,
		};
		const run = { attempt: 0, final: false };
		const { delivery } = await pendingDelivery("test:skip");
		await instanceA.db
			.update(outboxDelivery)
			.set({ state: "dead" })
			.where(eq(outboxDelivery.id, delivery.id));
		await deliverEvent(deps, delivery.id, run);
		await deliverEvent(deps, "00000000-0000-7000-8000-000000000000", run);
		expect(handle).not.toHaveBeenCalled();
	});

	it("records a failure, keeps the delivery pending and rethrows until the last attempt", async () => {
		const clock = new FakeClock(START);
		const registry = handlers({
			name: "test:fail",
			events: ["test:deliver.x"],
			handle: async () => {
				throw new Error("x".repeat(MAX_ERROR_LENGTH + 50));
			},
		});
		const deps = {
			database: instanceA.db,
			handlers: registry,
			clock: clock.now,
		};
		const { delivery } = await pendingDelivery("test:fail");

		await expect(
			deliverEvent(deps, delivery.id, { attempt: 0, final: false }),
		).rejects.toThrow("xxx");
		let row = await instanceA.db.query.outboxDelivery.findFirst({
			where: { id: delivery.id },
		});
		expect(row).toMatchObject({ state: "pending", attempts: 1 });
		expect(row!.lastError).toHaveLength(MAX_ERROR_LENGTH);

		await expect(
			deliverEvent(deps, delivery.id, { attempt: 8, final: true }),
		).rejects.toThrow();
		row = await instanceA.db.query.outboxDelivery.findFirst({
			where: { id: delivery.id },
		});
		expect(row).toMatchObject({ state: "dead", attempts: 2 });
	});

	it("records a thrown non-error and a handler that is not registered", async () => {
		const deps = {
			database: instanceA.db,
			handlers: handlers({
				name: "test:string",
				events: ["test:deliver.x"],
				handle: async () => {
					throw "plain text";
				},
			}),
			clock: new FakeClock(START).now,
		};
		const { delivery } = await pendingDelivery("test:string");
		await expect(
			deliverEvent(deps, delivery.id, { attempt: 0, final: true }),
		).rejects.toBe("plain text");
		expect(
			(await instanceA.db.query.outboxDelivery.findFirst({
				where: { id: delivery.id },
			}))!.lastError,
		).toBe("plain text");

		const missing = await pendingDelivery("test:gone");
		await expect(
			deliverEvent(deps, missing.delivery.id, { attempt: 0, final: false }),
		).rejects.toThrow('No outbox handler "test:gone" is registered');
	});

	it("delivers again after an interrupted run, with the same event id", async () => {
		// The handler's effect happened, but the instance died before the delivery was recorded:
		// the delivery is still pending, so the retried job runs the handler again.
		const ids: string[] = [];
		const registry = handlers({
			name: "test:twice",
			events: ["test:deliver.x"],
			handle: async (event: { id: string }) => {
				ids.push(event.id);
			},
		});
		const deps = {
			database: instanceA.db,
			handlers: registry,
			clock: new FakeClock(START).now,
		};
		const { eventId, delivery } = await pendingDelivery("test:twice");
		await deliverEvent(deps, delivery.id, { attempt: 0, final: false });
		await instanceA.db
			.update(outboxDelivery)
			.set({ state: "pending", deliveredAt: null })
			.where(eq(outboxDelivery.id, delivery.id));
		await deliverEvent(deps, delivery.id, { attempt: 0, final: false });
		expect(ids).toEqual([eventId, eventId]);
	});
});

describe("dead deliveries", () => {
	it("lists them newest first and redelivers each once", async () => {
		const clock = new FakeClock(START);
		const { delivery: older } = await pendingDelivery(
			"test:dead",
			"test:dead.a",
		);
		clock.advance({ minutes: 5 });
		const { delivery: newer } = await pendingDelivery(
			"test:dead",
			"test:dead.b",
		);
		for (const [delivery, at] of [
			[older, "2026-01-05T09:00:00Z"],
			[newer, "2026-01-05T09:05:00Z"],
		] as const) {
			await instanceA.db
				.update(outboxDelivery)
				.set({
					state: "dead",
					attempts: 9,
					lastError: "gave up",
					updatedAt: new FakeClock(at).now(),
				})
				.where(eq(outboxDelivery.id, delivery.id));
		}
		const dead = (await listDeadDeliveries(instanceA.db)).filter(
			(d) => d.handler === "test:dead",
		);
		expect(
			dead.map((d) => [d.id, d.eventName, d.attempts, d.lastError]),
		).toEqual([
			[newer.id, "test:dead.b", 9, "gave up"],
			[older.id, "test:dead.a", 9, "gave up"],
		]);
		expect(await listDeadDeliveries(instanceA.db, 1)).toHaveLength(1);

		const jobs = recorder();
		expect(await redeliverDead(instanceA.db, jobs, clock.now, older.id)).toBe(
			true,
		);
		expect(jobs.enqueue).toHaveBeenCalledWith(
			DELIVER_JOB,
			{ deliveryId: older.id },
			expect.objectContaining({ singletonKey: older.id }),
		);
		expect(
			(await instanceA.db.query.outboxDelivery.findFirst({
				where: { id: older.id },
			}))!.state,
		).toBe("pending");
		// Not dead any more, unknown, or delivered: nothing happens.
		expect(await redeliverDead(instanceA.db, jobs, clock.now, older.id)).toBe(
			false,
		);
		expect(
			await redeliverDead(
				instanceA.db,
				jobs,
				clock.now,
				"00000000-0000-7000-8000-000000000000",
			),
		).toBe(false);
		expect(jobs.enqueue).toHaveBeenCalledTimes(1);
	});
});

describe("cleanupOutbox", () => {
	it("removes old events that are delivered everywhere, and keeps the rest", async () => {
		const clock = new FakeClock(START);
		const old = new FakeClock("2025-12-01T00:00:00Z").now();
		const fresh = clock.now().subtract({ hours: 24 });
		async function event(
			dispatchedAt: typeof old | null,
			state?: "delivered" | "dead" | "pending",
		) {
			const [row] = await instanceA.db
				.insert(eventOutbox)
				.values({ name: "test:cleanup.x", payload: {}, dispatchedAt })
				.returning();
			if (state) {
				await instanceA.db.insert(outboxDelivery).values({
					eventId: row!.id,
					handler: "test:cleanup",
					state,
					deliveredAt: state === "delivered" ? old : null,
				});
			}
			return row!.id;
		}
		const gone = await event(old, "delivered");
		const goneNoHandlers = await event(old);
		const keepFresh = await event(fresh, "delivered");
		const keepDead = await event(old, "dead");
		const keepPending = await event(old, "pending");
		const keepUndispatched = await event(null);

		expect(RETENTION_DAYS).toBe(7);
		const removed = await cleanupOutbox(instanceA.db, clock.now);
		expect(removed).toBeGreaterThanOrEqual(2);
		const left = await instanceA.db.query.eventOutbox.findMany({
			where: { name: "test:cleanup.x" },
		});
		expect(left.map((e) => e.id).toSorted()).toEqual(
			[keepFresh, keepDead, keepPending, keepUndispatched].toSorted(),
		);
		expect([gone, goneNoHandlers]).not.toEqual(
			expect.arrayContaining(left.map((e) => e.id)),
		);
		// The delivery of a removed event went with it.
		expect(
			await instanceA.db.query.outboxDelivery.findFirst({
				where: { eventId: gone },
			}),
		).toBeUndefined();
	});
});

describe("relayEvent", () => {
	const ID = "0198f1a0-7000-7000-8000-00000000abcd";

	it("records a relayed event under its own id once, and enqueues the dispatcher only when it is new", async () => {
		const jobs = recorder();
		const event = { id: ID, name: "test:relay.once", payload: { n: 1 } };
		expect(
			await instanceA.db.transaction((tx) => relayEvent(tx, event, jobs)),
		).toBe(true);
		expect(
			await instanceA.db.transaction((tx) => relayEvent(tx, event, jobs)),
		).toBe(false);
		expect(jobs.enqueue).toHaveBeenCalledTimes(1);
		const row = await instanceA.db.query.eventOutbox.findFirst({
			where: { id: ID },
		});
		expect(row).toMatchObject({ name: "test:relay.once", payload: { n: 1 } });
	});

	it("refuses a name that is not namespace:name", async () => {
		await expect(
			instanceA.db.transaction((tx) =>
				relayEvent(tx, { id: ID, name: "not a name", payload: {} }, recorder()),
			),
		).rejects.toThrow(/Invalid outbox event name/);
	});
});
