import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor, useTestRole } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { createJobs } from "./boss.ts";
import { installJobs } from "./install.ts";
import type { JobDefinition, Jobs } from "./types.ts";

const database = await useTestDatabase();
const config = configFor(database);
const connection = dbConnectionOptions(config.db, "pool");
const pool = connect(connection, 2);
const log = { error: vi.fn(), warn: vi.fn() };
const started: Jobs[] = [];
afterAll(async () => {
	await Promise.all(started.map((jobs) => jobs.stop(1_000)));
	await pool.close();
});

/** Polls until `check` holds, or fails after the timeout. */
async function until(
	check: () => boolean | Promise<boolean>,
	timeout = 20_000,
): Promise<void> {
	const deadline = performance.now() + timeout;
	while (!(await check())) {
		if (performance.now() > deadline)
			throw new Error("The condition did not hold in time");
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

const seen = {
	flaky: [] as number[],
	failing: 0,
	transactional: [] as string[],
	spread: [] as number[],
	slow: { started: false, finished: false },
	held: { runs: 0, finished: false },
};

// Each test works its own definitions; the queues of all of them are installed once.
const definitions = {
	flaky: {
		name: "test:queue/flaky",
		retry: { limit: 2, delaySeconds: 1, backoff: true },
		handler: async (_data, run) => {
			seen.flaky.push(run.attempt);
			if (run.attempt < 2) throw new Error("try again");
		},
	},
	failing: {
		name: "test:queue/failing",
		retry: { limit: 1, delaySeconds: 1, backoff: false },
		handler: async () => {
			seen.failing += 1;
			throw new Error("always fails");
		},
	},
	keyed: {
		name: "test:queue/keyed",
		keyed: true,
		retry: { limit: 0, delaySeconds: 1, backoff: false },
		handler: async () => {},
	},
	transactional: {
		name: "test:queue/transactional",
		retry: { limit: 0, delaySeconds: 1, backoff: false },
		handler: async (data: object) => {
			seen.transactional.push((data as { id: string }).id);
		},
	},
	spread: {
		name: "test:queue/spread",
		concurrency: 2,
		retry: { limit: 0, delaySeconds: 1, backoff: false },
		handler: async (data: object) => {
			await new Promise((resolve) => setTimeout(resolve, 20));
			seen.spread.push((data as { n: number }).n);
		},
	},
	held: {
		name: "test:queue/held",
		keyed: true,
		retry: { limit: 0, delaySeconds: 1, backoff: false },
		handler: async () => {
			seen.held.runs += 1;
			await new Promise((resolve) => setTimeout(resolve, 800));
			seen.held.finished = true;
		},
	},
	slow: {
		name: "test:queue/slow",
		retry: { limit: 0, delaySeconds: 1, backoff: false },
		handler: async () => {
			seen.slow.started = true;
			await new Promise((resolve) => setTimeout(resolve, 800));
			seen.slow.finished = true;
		},
	},
} satisfies Record<string, JobDefinition>;

const all: JobDefinition[] = Object.values(definitions);
await installJobs(config, all, log);

/** Starts an instance that works (or only enqueues) the given definitions. */
async function instance(defs: JobDefinition[], work = true): Promise<Jobs> {
	const jobs = createJobs({
		connection,
		database: pool.db,
		definitions: defs,
		log,
	});
	started.push(jobs);
	await jobs.start(work);
	return jobs;
}

describe("the pg-boss job queue", () => {
	it("retries a failing job with backoff until it succeeds", async () => {
		const jobs = await instance([definitions.flaky]);
		await jobs.enqueue(definitions.flaky.name, {});
		await until(() => seen.flaky.length === 3);
		expect(seen.flaky).toEqual([0, 1, 2]);
	});

	it("moves a job that fails after its retries to the dead-letter queue", async () => {
		const jobs = await instance([definitions.failing]);
		await jobs.enqueue(definitions.failing.name, {});
		await until(() => seen.failing === 2);
		await until(async () => (await jobs.health()).dead === 1);
		expect(seen.failing).toBe(2);
		// Without this, nobody learns why the work of a job was not done.
		const entry = (attempt: number) =>
			expect.objectContaining({
				err: expect.objectContaining({ message: "always fails" }),
				job: definitions.failing.name,
				attempt,
			});
		expect(log.warn).toHaveBeenCalledWith(
			entry(0),
			"A job failed and runs again",
		);
		expect(log.error).toHaveBeenCalledExactlyOnceWith(
			entry(1),
			"A job failed for the last time",
		);
		log.error.mockClear();
	});

	it("deduplicates a keyed job while one with the same key is queued", async () => {
		const jobs = await instance([definitions.keyed], false);
		const first = await jobs.enqueue(
			definitions.keyed.name,
			{},
			{ singletonKey: "user-1" },
		);
		const again = await jobs.enqueue(
			definitions.keyed.name,
			{},
			{ singletonKey: "user-1" },
		);
		const other = await jobs.enqueue(
			definitions.keyed.name,
			{},
			{ singletonKey: "user-2" },
		);
		expect(first).not.toBeNull();
		expect(again).toBeNull();
		expect(other).not.toBeNull();
		expect((await jobs.health()).queued).toBeGreaterThanOrEqual(2);
	});

	it("cancels a queued keyed job, and the key can be queued again afterwards", async () => {
		const jobs = await instance([definitions.keyed], false);
		await jobs.enqueue(
			definitions.keyed.name,
			{},
			{ singletonKey: "cancel-me" },
		);
		await expect(
			jobs.cancelQueued(definitions.keyed.name, "cancel-me"),
		).resolves.toBe(1);
		await expect(
			jobs.cancelQueued(definitions.keyed.name, "cancel-me"),
		).resolves.toBe(0);
		await expect(
			jobs.cancelQueued(definitions.keyed.name, "never-queued"),
		).resolves.toBe(0);
		await expect(
			jobs.enqueue(definitions.keyed.name, {}, { singletonKey: "cancel-me" }),
		).resolves.not.toBeNull();
	});

	it("never cancels a running job: it finishes, and only the job queued behind it under the key is cancelled", async () => {
		const jobs = await instance([definitions.held]);
		await jobs.enqueue(definitions.held.name, {}, { singletonKey: "running" });
		await until(() => seen.held.runs === 1);
		// A singleton key guards queued jobs only, so a second job can wait behind the running one.
		await expect(
			jobs.enqueue(definitions.held.name, {}, { singletonKey: "running" }),
		).resolves.not.toBeNull();
		await expect(
			jobs.cancelQueued(definitions.held.name, "running"),
		).resolves.toBe(1);
		await until(() => seen.held.finished);
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(seen.held.runs).toBe(1);
	});

	it("runs a job enqueued in a committed transaction and never one from a rolled-back transaction", async () => {
		const jobs = await instance([definitions.transactional]);
		await expect(
			pool.db.transaction(async (tx) => {
				await jobs.enqueue(
					definitions.transactional.name,
					{ id: "rolled-back" },
					{ tx },
				);
				throw new Error("the change failed");
			}),
		).rejects.toThrow("the change failed");
		await pool.db.transaction(async (tx) => {
			await jobs.enqueue(
				definitions.transactional.name,
				{ id: "committed" },
				{ tx },
			);
		});
		await until(() => seen.transactional.length === 1);
		// Give a wrongly enqueued job time to be picked up before asserting its absence.
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		expect(seen.transactional).toEqual(["committed"]);
	});

	it("runs each job once when two workers share the queue", async () => {
		const first = await instance([definitions.spread]);
		const second = await instance([definitions.spread]);
		for (let n = 0; n < 30; n++) {
			await first.enqueue(definitions.spread.name, { n });
		}
		await until(() => seen.spread.length === 30);
		await new Promise((resolve) => setTimeout(resolve, 1_000));
		expect([...seen.spread].sort((a, b) => a - b)).toEqual(
			Array.from({ length: 30 }, (_, n) => n),
		);
		expect(second).not.toBe(first);
	});

	it("waits for a running job to finish when it stops", async () => {
		const jobs = await instance([definitions.slow]);
		await jobs.enqueue(definitions.slow.name, {});
		await until(() => seen.slow.started);
		expect(await jobs.health()).toEqual({ queued: 0, active: 1, dead: 0 });
		await jobs.stop(10_000);
		expect(seen.slow.finished).toBe(true);
	});

	it("reports the queue's counts", async () => {
		const jobs = await instance([definitions.spread], false);
		expect(await jobs.health()).toEqual({
			queued: expect.any(Number),
			active: expect.any(Number),
			dead: expect.any(Number),
		});
	});

	it("refuses to enqueue before it started, and stops a jobs instance that never started", async () => {
		const idle = createJobs({
			connection,
			database: pool.db,
			definitions: [definitions.spread],
			log,
		});
		await expect(idle.enqueue(definitions.spread.name, {})).rejects.toThrow(
			"used before start()",
		);
		await expect(idle.stop(1_000)).resolves.toBeUndefined();
	});

	it("installs twice in a row and two installs at once without conflict", async () => {
		await installJobs(config, all, log);
		await Promise.all([
			installJobs(config, all, log),
			installJobs(config, all, log),
		]);
		expect(log.error).not.toHaveBeenCalled();
	});

	it("lets the app login enqueue and work when another login installs the queue", async () => {
		const role = await useTestRole(database);
		const split = configFor(database, {
			DB_USER: role.name,
			DB_PASSWORD: role.password,
			DB_MIGRATE_USER: database.env.DB_USER,
			DB_MIGRATE_PASSWORD: database.env.DB_PASSWORD,
		});
		await installJobs(split, all, log);
		const appConnection = dbConnectionOptions(split.db, "pool");
		const appPool = connect(appConnection, 1);
		started.push({ stop: () => appPool.close() } as unknown as Jobs);
		const app = createJobs({
			connection: appConnection,
			database: appPool.db,
			definitions: [definitions.transactional],
			log,
		});
		started.push(app);
		await app.start(true);
		await app.enqueue(definitions.transactional.name, { id: "by-app-login" });
		await until(() => seen.transactional.includes("by-app-login"));
		// The handler has run, but the job is marked completed a moment later: wait for the drain.
		await until(async () => {
			const health = await app.health();
			return health.queued === 0 && health.active === 0;
		});
		expect(await app.health()).toEqual({ queued: 0, active: 0, dead: 0 });
	});
});
