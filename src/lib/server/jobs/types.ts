/**
 * The job queue's public types (SPEC §8, A6). Jobs are stored in PostgreSQL by pg-boss; every
 * instance may enqueue, and workers on any instance run them. Delivery is at least once.
 */
import type { Temporal } from "#lib/time/temporal.ts";
import type { Transaction } from "../db/index.ts";

/** A job's name: `<namespace>:<name>/<job>`, e.g. `core:audit/purge`. */
export type JobName = `${string}:${string}/${string}`;

/** The shape of a job name (checked when a definition is registered). */
export const JOB_NAME_PATTERN =
	/^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/;

export type RetryPolicy = {
	/** Retries after the first failure; the job is dead-lettered after the last one fails. */
	limit: number;
	/** Seconds before the first retry. */
	delaySeconds: number;
	/** Doubles the delay with each retry (with jitter), up to `maxDelaySeconds`. */
	backoff: boolean;
	maxDelaySeconds?: number;
};

/** What a handler learns about the run it is serving. */
export type JobRun = {
	id: string;
	/** 0 for the first attempt, 1 for the first retry, and so on. */
	attempt: number;
};

export type JobDefinition<Data extends object = object> = {
	name: JobName;
	/** Throwing fails the attempt; the retry policy decides what follows. Must be idempotent. */
	handler: (data: Data, run: JobRun) => Promise<void>;
	retry: RetryPolicy;
	/**
	 * `keyed`: a queue with a policy that makes `singletonKey` deduplicate (at most one queued job
	 * per key). Without it, every enqueue creates a job.
	 */
	keyed?: boolean;
	/** Concurrent jobs of this definition on one instance. Default 1. */
	concurrency?: number;
	/**
	 * A cron schedule in `tz` (an IANA zone). The queue fires it once across all instances, and only
	 * on instances that run the schedule. Without it, any existing schedule is removed.
	 */
	schedule?: { cron: string; tz: string; data?: Data };
};

export type EnqueueOptions = {
	/**
	 * Enqueue inside this transaction: the job becomes visible with the commit and is gone after a
	 * rollback. Without it, the job is committed on its own.
	 */
	tx?: Transaction;
	/** Run no sooner than this much after now (time units only). */
	delay?: Temporal.Duration;
	/** For keyed definitions: a job with this key already queued makes the call return `null`. */
	singletonKey?: string;
};

export type JobsHealth = {
	/** Jobs waiting to run, including delayed ones, over all definitions. */
	queued: number;
	/** Jobs running now, over all definitions. */
	active: number;
	/** Jobs waiting in dead-letter queues (failed after their retries). */
	dead: number;
};

export interface Jobs {
	/**
	 * Starts the queue connection. With `work`, this instance runs the job workers, the schedule
	 * and queue maintenance; without it, it only enqueues.
	 */
	start(work: boolean): Promise<void>;
	/** Enqueues a job. Resolves to the job id, or `null` when a singleton key deduplicated it. */
	enqueue(
		name: JobName,
		data: object,
		options?: EnqueueOptions,
	): Promise<string | null>;
	health(): Promise<JobsHealth>;
	/** Waits up to `timeoutMs` for running jobs to finish, then closes the connection. */
	stop(timeoutMs: number): Promise<void>;
}
