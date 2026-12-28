/**
 * The pg-boss implementation of `Jobs` (docs/adr/0025-jobs-with-pg-boss.md). The only module that
 * imports pg-boss; everything else uses the `Jobs` interface.
 */
import { DrizzleQueryError, sql } from "drizzle-orm";
import { fromDrizzle, PgBoss } from "pg-boss";
import type { DbConnectionOptions } from "../config.ts";
import type { Database } from "../db/client.ts";
import type { Logger } from "../log.ts";
import type { JobDefinition, Jobs, JobsHealth } from "./types.ts";

/** The schema pg-boss keeps its tables and functions in. */
export const JOBS_SCHEMA = "pgboss";

/** Connections of the queue's own pool. Small: enqueueing and working take few. */
const POOL_MAX = 4;

/**
 * The pg-boss queue of a job. pg-boss allows no colon in queue names, so the namespace separator
 * becomes a period (`core:audit/purge` is queue `core.audit/purge`); the mapping is one-to-one.
 */
export function queueName(name: string): string {
	return name.replace(":", ".");
}

/** The dead-letter queue of a job: where it lands after its retries. */
export function deadLetterName(name: string): string {
	return `${queueName(name)}.dead`;
}

/** pg-boss takes `user`, the app's connection options name it `username`. */
export function pgOptions(connection: DbConnectionOptions, max: number) {
	return {
		host: connection.host,
		port: connection.port,
		database: connection.database,
		user: connection.username,
		password: connection.password,
		ssl: connection.ssl,
		max,
	};
}

/** The queue's policy for a definition. `stately` lets a singleton key deduplicate. */
export function queueOptions(definition: JobDefinition) {
	const { retry } = definition;
	return {
		policy: definition.keyed ? ("stately" as const) : ("standard" as const),
		retryLimit: retry.limit,
		retryDelay: retry.delaySeconds,
		retryBackoff: retry.backoff,
		// pg-boss rejects an explicit undefined, so the limit is passed only when set.
		...(retry.maxDelaySeconds === undefined
			? {}
			: { retryDelayMax: retry.maxDelaySeconds }),
		...(definition.timeoutSeconds === undefined
			? {}
			: { expireInSeconds: definition.timeoutSeconds }),
		...(definition.heartbeatSeconds === undefined
			? {}
			: { heartbeatSeconds: definition.heartbeatSeconds }),
		deadLetter: deadLetterName(definition.name),
	};
}

/** The outbox's queues (`core:outbox/…`), which deliver the events of every state change. */
const OUTBOX_QUEUE_PREFIX = "core:outbox/";

/**
 * The polling interval of the outbox queues. pg-boss waits the base interval after every fetch,
 * even one that returned a job, so at its default of 2 s a worker takes one job per 2 s: with four
 * delivery workers per instance, a burst of events waited tens of seconds. 0.5 s is pg-boss's minimum.
 */
const OUTBOX_POLLING_SECONDS = 0.5;

/** The workers of a definition: its concurrency, and the outbox's faster polling. */
export function workOptions(definition: JobDefinition) {
	return {
		localConcurrency: definition.concurrency ?? 1,
		...(definition.name.startsWith(OUTBOX_QUEUE_PREFIX)
			? { pollingIntervalSeconds: OUTBOX_POLLING_SECONDS }
			: {}),
	};
}

/**
 * Creates the queues of the definitions (and their dead-letter queues), in the schema
 * `JOBS_SCHEMA`. Needs DDL rights: run it as the schema owner (`installJobs`).
 */
export async function createQueues(
	boss: PgBoss,
	definitions: readonly JobDefinition[],
): Promise<void> {
	for (const definition of definitions) {
		await boss.createQueue(deadLetterName(definition.name), {
			policy: "standard",
		});
		await boss.createQueue(
			queueName(definition.name),
			queueOptions(definition),
		);
	}
}

/**
 * What the log says about a failed job: the error without its data. A failed query names the values it was run
 * with, which can be personal, so the database's own error stands for it.
 */
export function failureOf(error: unknown): {
	type?: string;
	message: string;
	code?: unknown;
	stack?: string;
} {
	const reason = error instanceof DrizzleQueryError ? error.cause : error;
	if (!(reason instanceof Error)) return { message: String(reason) };
	return {
		type: reason.name,
		message: reason.message,
		...("code" in reason ? { code: reason.code } : {}),
		...(reason.stack === undefined ? {} : { stack: reason.stack }),
	};
}

/** The listener for the queue's own errors (its background maintenance, its connection). */
export function queueErrorListener(log: Pick<Logger, "error">) {
	return (error: Error): void => {
		log.error({ err: error }, "The job queue reported an error");
	};
}

export function createJobs({
	connection,
	database,
	definitions,
	log,
}: {
	connection: DbConnectionOptions;
	/** The app's pool, which reads the live job states for `health()`. */
	database: Database;
	definitions: readonly JobDefinition[];
	log: Pick<Logger, "error" | "warn">;
}): Jobs {
	let boss: PgBoss | undefined;
	const deadNames = new Set(
		definitions.map((definition) => deadLetterName(definition.name)),
	);
	const names = definitions.flatMap((definition) => [
		queueName(definition.name),
		deadLetterName(definition.name),
	]);
	const started = (): PgBoss => {
		if (!boss) throw new Error("The job queue was used before start()");
		return boss;
	};

	return {
		async start(work) {
			const instance = new PgBoss({
				...pgOptions(connection, POOL_MAX),
				schema: JOBS_SCHEMA,
				// The schema and queues are installed by `installJobs`, as the schema owner.
				migrate: false,
				createSchema: false,
				// Maintenance (retries, expiry, the cron schedule) runs on working instances only.
				supervise: work,
				schedule: work,
			});
			instance.on("error", queueErrorListener(log));
			await instance.start();
			boss = instance;
			if (!work) return;
			for (const definition of definitions) {
				await instance.work(
					queueName(definition.name),
					workOptions(definition),
					async ([job]) => {
						const attempt = job!.retryCount;
						try {
							await definition.handler(job!.data as object, {
								id: job!.id,
								attempt,
							});
						} catch (error) {
							const entry = {
								err: failureOf(error),
								job: definition.name,
								attempt,
							};
							if (attempt < definition.retry.limit) {
								log.warn(entry, "A job failed and runs again");
							} else {
								log.error(entry, "A job failed for the last time");
							}
							throw error;
						}
					},
				);
				if (definition.schedule) {
					await instance.schedule(
						queueName(definition.name),
						definition.schedule.cron,
						definition.schedule.data ?? {},
						{ tz: definition.schedule.tz },
					);
				} else {
					await instance.unschedule(queueName(definition.name));
				}
			}
		},

		async enqueue(name, data, { tx, delay, singletonKey } = {}) {
			return started().send(queueName(name), data, {
				// The adapter sends the enqueue through the caller's drizzle transaction.
				db: tx ? fromDrizzle(tx, sql) : undefined,
				startAfter: delay?.total({ unit: "seconds" }),
				singletonKey,
			});
		},

		async cancelQueued(name, key) {
			// raw-sql: pg-boss's own cancel also reaches a running job; this update is limited to the states before
			// `active`, sets the columns pg-boss sets when it cancels, and runs in one statement. installJobs grants
			// the app login UPDATE on the queue's tables.
			const rows = await database.execute<{ id: string }>(sql`
				UPDATE ${sql.identifier(JOBS_SCHEMA)}.job
				SET state = 'cancelled', completed_on = ${sql.identifier(JOBS_SCHEMA)}.job_now()
				WHERE name = ${queueName(name)}
				AND singleton_key = ${key}
				AND state < 'active'
				RETURNING id`);
			return rows.length;
		},

		async health(): Promise<JobsHealth> {
			started();
			// raw-sql: pg-boss's queue counters are refreshed by its monitor, so the live job states are
			// counted here. The app login reads the queue's tables (installJobs grants it).
			const rows = await database.execute<{
				name: string;
				state: string;
				count: number;
			}>(sql`
				SELECT name, state, count(*)::int AS count
				FROM ${sql.identifier(JOBS_SCHEMA)}.job
				WHERE name IN (${sql.join(
					names.map((name) => sql`${name}`),
					sql`, `,
				)})
				AND state IN ('created', 'retry', 'active')
				GROUP BY name, state`);
			const health: JobsHealth = { queued: 0, active: 0, dead: 0 };
			for (const { name, state, count } of rows) {
				if (deadNames.has(name)) health.dead += count;
				else if (state === "active") health.active += count;
				else health.queued += count;
			}
			return health;
		},

		async stop(timeoutMs) {
			const instance = boss;
			boss = undefined;
			await instance?.stop({ graceful: true, timeout: timeoutMs, close: true });
		},
	};
}
