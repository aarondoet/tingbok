/**
 * The job queue's public types. Jobs are stored in PostgreSQL by pg-boss; every
 * instance may enqueue, and workers on any instance run them. Delivery is at least once.
 */
import type { Transaction } from "../db/index.ts";
import {
	type EnqueueOptions as SharedEnqueueOptions,
	type JobDefinition,
	JOB_NAME_PATTERN,
	type JobName,
	type JobRun,
	type RetryPolicy,
} from "@tingbok/plugin-sdk/runtime";

export { JOB_NAME_PATTERN };
export type { JobDefinition, JobName, JobRun, RetryPolicy };

/** The enqueue options of the host: the transaction is the host's database transaction. */
export type EnqueueOptions = SharedEnqueueOptions<Transaction>;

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
	/**
	 * Cancels the jobs of one name that are still queued (waiting or retrying, never running) under one
	 * singleton key. Resolves to how many were cancelled; once cancelled, the key can be queued again.
	 */
	cancelQueued(name: JobName, key: string): Promise<number>;
	health(): Promise<JobsHealth>;
	/** Waits up to `timeoutMs` for running jobs to finish, then closes the connection. */
	stop(timeoutMs: number): Promise<void>;
}
