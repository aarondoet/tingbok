/*
 * The jobs of instance exports (ADR 0073): one builds a requested export, one cleans up every ten minutes.
 * The dependencies are resolved when a job runs, after the instance started.
 */
import { getTimezone } from "#lib/time/timezone.ts";
import type { JobDefinition } from "../jobs/types.ts";
import { CLEANUP_CRON } from "../storage/jobs.ts";
import {
	cleanupExports,
	EXPORT_RETRIES,
	EXPORT_RUN_JOB,
	EXPORT_TIMEOUT_SECONDS,
	runExport,
	type RunDeps,
} from "./exports.ts";

export async function exportJobs(
	deps: () => RunDeps,
): Promise<JobDefinition[]> {
	return [
		{
			name: EXPORT_RUN_JOB,
			retry: { limit: EXPORT_RETRIES, delaySeconds: 30, backoff: true },
			timeoutSeconds: EXPORT_TIMEOUT_SECONDS,
			// A crashed instance is noticed by its silence, not after the six hours.
			heartbeatSeconds: 60,
			handler: (data, run) =>
				runExport(deps(), data as { exportId: string }, run),
		},
		{
			name: "core:export/cleanup",
			retry: { limit: 3, delaySeconds: 60, backoff: true },
			handler: async () => {
				const { files, clock } = deps();
				await cleanupExports(files.database, clock);
			},
			schedule: { cron: CLEANUP_CRON, tz: await getTimezone() },
		},
	];
}
