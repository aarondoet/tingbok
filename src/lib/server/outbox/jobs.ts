/**
 * The outbox's jobs, registered with the queue (ADR 0025):
 *
 * - `core:outbox/dispatch` fans events out to their handlers. `emit` enqueues it in the event's
 *   transaction; a schedule every minute is the safety net for a wake-up that was deduplicated
 *   against a job already running, or lost with a stopped instance.
 * - `core:outbox/deliver` runs one handler for one event, keyed by the delivery, with the retry
 *   policy that ends in a dead delivery.
 * - `core:outbox/cleanup` removes old delivered events once a day.
 */
import { getTimezone } from "#lib/time/timezone.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { Database } from "../db/client.ts";
import { type Logger, logger } from "../log.ts";
import type { JobDefinition, Jobs } from "../jobs/types.ts";
import {
	CLEANUP_JOB,
	cleanupOutbox,
	DELIVER_JOB,
	DELIVER_RETRY_LIMIT,
	deliverEvent,
	DISPATCH_JOB,
	dispatchEvents,
} from "./core.ts";
import type { HandlerRegistry } from "./registry.ts";

/** Every minute. */
export const DISPATCH_CRON = "* * * * *";

/** Every day at 03:45 in the instance zone, between the audit purge and the orphan sweep. */
export const OUTBOX_CLEANUP_CRON = "45 3 * * *";

export type OutboxJobsOptions = {
	database: Database;
	handlers: HandlerRegistry;
	jobs: () => Pick<Jobs, "enqueue">;
	clock?: () => Temporal.Instant;
	log?: Pick<Logger, "info">;
};

export async function outboxJobs({
	database,
	handlers,
	jobs,
	clock = () => Temporal.Now.instant(),
	log = logger,
}: OutboxJobsOptions): Promise<JobDefinition[]> {
	const tz = await getTimezone();
	return [
		{
			name: DISPATCH_JOB,
			keyed: true,
			retry: { limit: 5, delaySeconds: 5, backoff: true, maxDelaySeconds: 300 },
			handler: async () => {
				await dispatchEvents({ database, handlers, jobs: jobs(), clock });
			},
			schedule: { cron: DISPATCH_CRON, tz },
		},
		{
			name: DELIVER_JOB,
			keyed: true,
			concurrency: 4,
			retry: {
				limit: DELIVER_RETRY_LIMIT,
				delaySeconds: 30,
				backoff: true,
				maxDelaySeconds: 3600,
			},
			handler: async (data, run) => {
				const { deliveryId } = data as { deliveryId: string };
				await deliverEvent({ database, handlers, clock }, deliveryId, {
					attempt: run.attempt,
					final: run.attempt >= DELIVER_RETRY_LIMIT,
				});
			},
		},
		{
			name: CLEANUP_JOB,
			retry: {
				limit: 5,
				delaySeconds: 60,
				backoff: true,
				maxDelaySeconds: 3600,
			},
			handler: async () => {
				const removed = await cleanupOutbox(database, clock);
				if (removed > 0) {
					log.info({ removed }, `Removed ${removed} delivered outbox event(s)`);
				}
			},
			schedule: { cron: OUTBOX_CLEANUP_CRON, tz },
		},
	];
}
