/*
 * The job vocabulary that registrations and the queue share: names, retry policies, definitions and
 * enqueue options. The queue itself (pg-boss) is the host's; these are its public types.
 */
import type { Temporal } from "../time/index.ts";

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
	/** The longest one attempt may take, up to 24 hours; then it fails and is retried. Default 15 minutes. */
	timeoutSeconds?: number;
	/**
	 * The worker reports that it is alive at half this interval (at least 10 seconds), and an attempt whose
	 * worker went silent fails and is retried. Without it, only the timeout notices a crashed instance.
	 */
	heartbeatSeconds?: number;
	/**
	 * A cron schedule in `tz` (an IANA zone). The queue fires it once across all instances, and only
	 * on instances that run the schedule. Without it, any existing schedule is removed.
	 */
	schedule?: { cron: string; tz: string; data?: Data };
};

/** Options of an enqueue. `Tx` is the host's transaction type. */
export type EnqueueOptions<Tx = unknown> = {
	/**
	 * Enqueue inside this transaction: the job becomes visible with the commit and is gone after a
	 * rollback. Without it, the job is committed on its own.
	 */
	tx?: Tx;
	/** Run no sooner than this much after now (time units only). */
	delay?: Temporal.Duration;
	/** For keyed definitions: a job with this key already queued makes the call return `null`. */
	singletonKey?: string;
};
