/**
 * The rate limiter's cleanup job. The queue fires the schedule once across all instances, and the
 * cleanup is idempotent, so a repeated run is harmless.
 */
import { getTimezone } from "#lib/time/timezone.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { Database } from "../db/client.ts";
import type { JobDefinition, JobName } from "../jobs/types.ts";
import { cleanupRateLimits } from "./limiter.ts";

/** `core:ratelimit/cleanup` runs every hour, at minute 17. */
export const RATELIMIT_CLEANUP_CRON = "17 * * * *";
export const RATELIMIT_CLEANUP_JOB: JobName = "core:ratelimit/cleanup";

export async function rateLimitJobs({
	database,
	clock = () => Temporal.Now.instant(),
}: {
	database: Database;
	clock?: () => Temporal.Instant;
}): Promise<JobDefinition[]> {
	return [
		{
			name: RATELIMIT_CLEANUP_JOB,
			retry: {
				limit: 5,
				delaySeconds: 60,
				backoff: true,
				maxDelaySeconds: 3600,
			},
			handler: async () => {
				await cleanupRateLimits({ database, clock });
			},
			schedule: { cron: RATELIMIT_CLEANUP_CRON, tz: await getTimezone() },
		},
	];
}
