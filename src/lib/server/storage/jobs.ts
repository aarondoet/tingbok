/**
 * The stored-file jobs (SPEC §10.3, ADR 0026), registered with the queue (ADR 0025). The queue fires
 * each schedule once across all instances; the routines are idempotent, so a repeated run is safe.
 */
import { getTimezone } from "#lib/time/timezone.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { Database } from "../db/client.ts";
import type { StorageConfig } from "../config.ts";
import { type Logger, logger } from "../log.ts";
import type { JobDefinition } from "../jobs/types.ts";
import { cleanupDeleting, cleanupOrphans, cleanupPending } from "./cleanup.ts";
import type { Storage } from "./types.ts";

/** Every ten minutes: abandoned uploads and deletions are finished promptly. */
export const CLEANUP_CRON = "*/10 * * * *";

/** Once a day, after the audit purge: the storage is listed in full, which is the costly step. */
export const ORPHAN_SWEEP_CRON = "15 4 * * *";

export type StorageJobsOptions = {
	database: Database;
	storage: Storage;
	config: StorageConfig;
	clock?: () => Temporal.Instant;
	log?: Pick<Logger, "info">;
};

export async function storageJobs({
	database,
	storage,
	config,
	clock = () => Temporal.Now.instant(),
	log = logger,
}: StorageJobsOptions): Promise<JobDefinition[]> {
	const tz = await getTimezone();
	const retry = {
		limit: 5,
		delaySeconds: 60,
		backoff: true,
		maxDelaySeconds: 3600,
	};
	const deps = { database, storage, clock };

	return [
		{
			name: "storage:cleanup/pending",
			retry,
			handler: async () => {
				const abandoned = await cleanupPending(deps);
				if (abandoned > 0) {
					log.info(
						{ abandoned },
						`Abandoned ${abandoned} stored file upload(s) that were never committed`,
					);
				}
			},
			schedule: { cron: CLEANUP_CRON, tz },
		},
		{
			name: "storage:cleanup/deleting",
			retry,
			handler: async () => {
				const removed = await cleanupDeleting(deps);
				if (removed > 0) {
					log.info({ removed }, `Removed ${removed} deleted stored file(s)`);
				}
			},
			schedule: { cron: CLEANUP_CRON, tz },
		},
		{
			name: "storage:cleanup/orphans",
			retry,
			handler: async () => {
				const removed = await cleanupOrphans({
					...deps,
					graceSeconds: config.orphanGraceSeconds,
				});
				if (removed > 0) {
					log.info(
						{ removed },
						`Removed ${removed} stored object(s) that no file row names`,
					);
				}
			},
			schedule: { cron: ORPHAN_SWEEP_CRON, tz },
		},
	];
}
