import { afterAll, expect, it, vi } from "vitest";
import { configFor } from "../helpers/db.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { Temporal } from "../../src/lib/time/temporal.ts";
import { dbConnectionOptions } from "../../src/lib/server/config.ts";
import { connect } from "../../src/lib/server/db/client.ts";
import { createJobs } from "../../src/lib/server/jobs/boss.ts";
import { installJobs } from "../../src/lib/server/jobs/install.ts";
import type { JobDefinition, Jobs } from "../../src/lib/server/jobs/types.ts";

// Two queue clients on one database stand in for two app instances: the queue is their only shared state.
const database = await useTestDatabase();
const config = configFor(database);
const connection = dbConnectionOptions(config.db, "pool");
const log = { error: vi.fn(), warn: vi.fn() };
const pools = [connect(connection, 2), connect(connection, 2)];
const clients: Jobs[] = [];

const seen = { runs: [] as string[] };
const held: JobDefinition = {
	name: "multi:cancel/held",
	keyed: true,
	retry: { limit: 0, delaySeconds: 1, backoff: false },
	handler: async (data: object) => {
		seen.runs.push((data as { id: string }).id);
	},
};
const immediate: JobDefinition = {
	name: "multi:cancel/now",
	keyed: true,
	retry: { limit: 0, delaySeconds: 1, backoff: false },
	handler: async (data: object) => {
		seen.runs.push((data as { id: string }).id);
	},
};
const all = [held, immediate];
await installJobs(config, all, log);

afterAll(async () => {
	await Promise.all(clients.map((jobs) => jobs.stop(1_000)));
	await Promise.all(pools.map((pool) => pool.close()));
});

/** Polls until `check` holds, or fails after the timeout. */
async function until(check: () => boolean, timeout = 20_000): Promise<void> {
	const deadline = performance.now() + timeout;
	while (!check()) {
		if (performance.now() > deadline)
			throw new Error("The condition did not hold in time");
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

it("cancels a delayed job that another instance queued, and no instance runs it", async () => {
	const first = createJobs({
		connection,
		database: pools[0]!.db,
		definitions: all,
		log,
	});
	const second = createJobs({
		connection,
		database: pools[1]!.db,
		definitions: all,
		log,
	});
	clients.push(first, second);
	await first.start(true);
	await second.start(true);

	await first.enqueue(
		held.name,
		{ id: "later" },
		{
			singletonKey: "meeting-7",
			delay: Temporal.Duration.from({ minutes: 10 }),
		},
	);
	await expect(second.cancelQueued(held.name, "meeting-7")).resolves.toBe(1);

	// The workers of both instances are live: a job that is due runs, and the cancelled one never does.
	await first.enqueue(immediate.name, { id: "due" }, { singletonKey: "due" });
	await until(() => seen.runs.includes("due"));
	expect(seen.runs).toEqual(["due"]);
});
