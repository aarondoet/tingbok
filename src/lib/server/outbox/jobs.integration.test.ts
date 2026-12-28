/**
 * The outbox on the real job queue (pg-boss): an event emitted in a committed transaction reaches
 * its handler, one emitted in a rolled-back transaction never does, and a failing handler is
 * recorded and retried by the queue.
 */
import { afterAll, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { createJobs } from "../jobs/boss.ts";
import { installJobs } from "../jobs/install.ts";
import type { Jobs } from "../jobs/types.ts";
import { emitEvent } from "./core.ts";
import { outboxJobs } from "./jobs.ts";
import { createHandlerRegistry } from "./registry.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const pool = connect(dbConnectionOptions(config.db, "pool"), 4);

const received: string[] = [];
let failures = 0;
const handlers = createHandlerRegistry();
handlers.register({
	name: "test:record",
	events: ["test:jobs.ping"],
	handle: async (event) => {
		received.push(event.id);
	},
});
handlers.register({
	name: "test:flaky",
	events: ["test:jobs.ping"],
	handle: async () => {
		failures += 1;
		throw new Error("handler down");
	},
});

let queue: Jobs | undefined;
afterAll(async () => {
	await queue?.stop(1_000);
	await pool.close();
});

async function until(
	check: () => Promise<boolean> | boolean,
	timeout = 20_000,
) {
	const deadline = performance.now() + timeout;
	while (!(await check())) {
		if (performance.now() > deadline) throw new Error("Timed out");
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

it("delivers committed events, never rolled-back ones, and records a failing handler", async () => {
	const definitions = await outboxJobs({
		database: pool.db,
		handlers,
		jobs: () => queue!,
	});
	await installJobs(config, definitions, { error: vi.fn() });
	queue = createJobs({
		connection: dbConnectionOptions(config.db, "pool"),
		database: pool.db,
		definitions,
		log: { error: vi.fn(), warn: vi.fn() },
	});
	await queue.start(true);

	let rolledBack = "";
	await expect(
		pool.db.transaction(async (tx) => {
			rolledBack = await emitEvent(
				tx,
				{ name: "test:jobs.ping", payload: {} },
				queue!,
			);
			throw new Error("rolled back");
		}),
	).rejects.toThrow("rolled back");

	const committed = await pool.db.transaction((tx) =>
		emitEvent(tx, { name: "test:jobs.ping", payload: { ok: true } }, queue!),
	);

	await until(async () => {
		const rows = await pool.db.query.outboxDelivery.findMany({
			where: { eventId: committed },
		});
		return (
			rows.some(
				(row) => row.handler === "test:record" && row.state === "delivered",
			) &&
			rows.some((row) => row.handler === "test:flaky" && row.attempts === 1)
		);
	});
	expect(received).toEqual([committed]);
	expect(received).not.toContain(rolledBack);
	expect(failures).toBe(1);

	const flaky = await pool.db.query.outboxDelivery.findFirst({
		where: { eventId: committed, handler: "test:flaky" },
	});
	expect(flaky).toMatchObject({
		state: "pending",
		attempts: 1,
		lastError: "handler down",
	});
	expect(
		await pool.db.query.eventOutbox.findFirst({ where: { id: rolledBack } }),
	).toBeUndefined();
});
