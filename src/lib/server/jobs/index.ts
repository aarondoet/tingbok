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
import { auth } from "../auth/index.ts";
import { backgroundRefreshJobs } from "../auth/background-refresh.ts";
import { collabJobs } from "../collab/compaction.ts";
import { pluginDbJobs } from "../../plugin-runtime/db.ts";
import { exportRunDeps } from "../export/index.ts";
import { exportJobs } from "../export/jobs.ts";
import { compileJobs } from "../indexer/compile.ts";
import { indexerJobs, instanceIndexerDeps } from "../indexer/index.ts";
import { outboxJobs } from "../outbox/jobs.ts";
import { outboxHandlers } from "../outbox/registry.ts";
import { publishJobs } from "../protocols/publish.ts";
import { instanceRulesDeps } from "../rules/instance.ts";
import { registerRuleHandlers, rulesJobs } from "../rules/jobs.ts";
import { registerWebhookDeps, webhookJobs } from "../webhooks/index.ts";
import { hookEngine } from "../../plugin-runtime/instance.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import { rateLimitJobs } from "../ratelimit/jobs.ts";
import { storage } from "../storage/index.ts";
import { storageJobs } from "../storage/jobs.ts";
import { Temporal } from "#lib/time/temporal.ts";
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
/** Whether `current` has started with all its workers, for the readiness answer. */
let ready = false;

type StartOptions = {
	definitions?: readonly JobDefinition[];
	/** The jobs of the plugins that run on this instance, added to the core's. */
	pluginJobs?: readonly JobDefinition[];
	exit?: (code: number) => never;
	log?: Pick<Logger, "fatal" | "info" | "error" | "warn">;
};

/**
 * Installs the queue and starts this instance's connection. When the queue cannot be installed
 * (unreachable, missing privileges), it logs why and ends the process with code 1, like the
 * database migrations do.
 */
export async function startJobs(
	config: Config,
	{
		definitions,
		pluginJobs = [],
		exit = process.exit,
		log = logger,
	}: StartOptions = {},
): Promise<void> {
	// The background refresh of the groups (P2-16) enqueues through this instance's queue and
	// refreshes through its authentication, both only when a job runs (after startup).
	const indexerDeps = definitions ? undefined : await instanceIndexerDeps();
	// The rules' outbox handler (on-create and after-publish rules) is static configuration, like the indexer's.
	registerRuleHandlers(() => jobs());
	// The webhooks' handler and jobs need the same dependencies, resolved when they run (after startup).
	registerWebhookDeps(() => ({
		database: db(),
		jobs: jobs(),
		hooks: hookEngine.core,
		clock: () => Temporal.Now.instant(),
		settingsKey: config.settingsEncryptionKey.reveal(),
		policy: config.webhooks.policy,
		publicUrl: config.publicUrl,
	}));
	const registered = definitions ?? [
		...pluginJobs,
		...(await coreJobs(config, { log })),
		...(await rateLimitJobs({ database: db() })),
		...(await outboxJobs({
			database: db(),
			handlers: outboxHandlers,
			jobs,
			log,
		})),
		...(await pluginDbJobs()),
		...(await webhookJobs()),
		...collabJobs({ database: db() }),
		...(await indexerJobs(indexerDeps!, () => jobs())),
		...compileJobs(indexerDeps!, jobs),
		...publishJobs(
			{ database: db(), hooks: hookEngine.core },
			await getTimezone(),
		),
		...(await storageJobs({
			database: db(),
			storage: storage(),
			config: config.storage,
			log,
		})),
		...(await exportJobs(exportRunDeps)),
		...(await rulesJobs(instanceRulesDeps)),
		...(await backgroundRefreshJobs({
			db,
			interval: Temporal.Duration.from({
				seconds: config.auth.groups.backgroundRefreshIntervalSeconds,
			}),
			jobs,
			auth,
		})),
	];
	try {
		await installJobs(config, registered, log);
	} catch (error) {
		log.fatal(
			{ err: error },
			"Could not install the job queue; check that the migrating login can create its schema",
		);
		return exit(1);
	}
	const queue = createJobs({
		connection: dbConnectionOptions(config.db, "pool"),
		database: db(),
		definitions: registered,
		log,
	});
	// The first workers take jobs while the others are still being started, and a job may enqueue another one.
	current = queue;
	await queue.start(config.workers.mode !== "disabled");
	ready = true;
	log.info(
		{ mode: config.workers.mode, jobs: registered.map((job) => job.name) },
		config.workers.mode === "disabled"
			? "Job workers are disabled on this instance; it enqueues jobs only"
			: "Job workers started on this instance",
	);
}

/** The instance's queue. */
export function jobs(): Jobs {
	if (!current) throw new Error("The job queue was used before startJobs()");
	return current;
}

/** Readiness of the queue on this instance. */
export async function checkJobs(): Promise<JobsCheck> {
	if (!current || !ready) return { status: "unknown" };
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
	ready = false;
	await instance?.stop(DRAIN_TIMEOUT_MS);
}
