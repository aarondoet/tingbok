/**
 * The instance's job queue (docs/adr/0025-jobs-with-pg-boss.md). At startup the instance installs
 * the queue as the schema owner and starts its connection; with `WORKER_ONLY` or the default mode
 * it also runs the workers and the schedule; with `WORKER_DISABLED` it only enqueues. Enqueueing
 * works everywhere, including inside the caller's transaction (`enqueue(..., { tx })`).
 */
import type { Config } from "../config.ts";
import { type Logger, logger } from "../log.ts";
import { dbConnectionOptions } from "../config.ts";
import { db } from "../db/index.ts";
import { createJobs } from "./boss.ts";
import { coreJobs } from "./core.ts";
import { installJobs } from "./install.ts";
import type { JobDefinition, Jobs, JobsHealth } from "./types.ts";

export type { EnqueueOptions, JobName, JobsHealth } from "./types.ts";
export type { JobDefinition, JobRun } from "./types.ts";
export { JOB_NAME_PATTERN } from "./types.ts";

/** Running jobs get this long to finish when the instance drains. */
export const DRAIN_TIMEOUT_MS = 30_000;

/** The readiness answer for the queue: `unknown` before it started on this instance. */
export type JobsCheck =
	({ status: "ok" } & JobsHealth) | { status: "fail" } | { status: "unknown" };

let current: Jobs | undefined;

type StartOptions = {
	definitions?: readonly JobDefinition[];
	exit?: (code: number) => never;
	log?: Pick<Logger, "fatal" | "info" | "error">;
};

/**
 * Installs the queue and starts this instance's connection. When the queue cannot be installed
 * (unreachable, missing privileges), it logs why and ends the process with code 1, like the
 * database migrations do.
 */
export async function startJobs(
	config: Config,
	{ definitions, exit = process.exit, log = logger }: StartOptions = {},
): Promise<void> {
	const registered = definitions ?? (await coreJobs(config, { log }));
	try {
		await installJobs(config, registered, log);
	} catch (error) {
		log.fatal(
			{ err: error },
			"Could not install the job queue; check that the migrating login can create its schema",
		);
		return exit(1);
	}
	const jobs = createJobs({
		connection: dbConnectionOptions(config.db, "pool"),
		database: db(),
		definitions: registered,
		log,
	});
	await jobs.start(config.workers.mode !== "disabled");
	log.info(
		{ mode: config.workers.mode, jobs: registered.map((job) => job.name) },
		config.workers.mode === "disabled"
			? "Job workers are disabled on this instance; it enqueues jobs only"
			: "Job workers started on this instance",
	);
	current = jobs;
}

/** The instance's queue. */
export function jobs(): Jobs {
	if (!current) throw new Error("The job queue was used before startJobs()");
	return current;
}

/** Readiness of the queue on this instance. */
export async function checkJobs(): Promise<JobsCheck> {
	if (!current) return { status: "unknown" };
	try {
		return { status: "ok", ...(await current.health()) };
	} catch {
		return { status: "fail" };
	}
}

/** Drains the queue: waits for running jobs (up to `DRAIN_TIMEOUT_MS`), then closes it. */
export async function stopJobs(): Promise<void> {
	const instance = current;
	current = undefined;
	await instance?.stop(DRAIN_TIMEOUT_MS);
}
