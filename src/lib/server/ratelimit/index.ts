/**
 * The core rate limiter for the instance: `rateLimit(rule)` counts a request against the shared
 * PostgreSQL counters (SPEC §10.2). Use `consumeRateLimit` in tests, with an injected database and
 * clock.
 */
import { db } from "../db/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import {
	consumeRateLimit,
	type RateLimitDecision,
	type RateLimitRule,
} from "./limiter.ts";

export {
	checkRule,
	cleanupRateLimits,
	consumeRateLimit,
	MAX_WINDOW_SECONDS,
	type RateLimitDecision,
	type RateLimitRule,
	windowStartOf,
} from "./limiter.ts";
export {
	rateLimitJobs,
	RATELIMIT_CLEANUP_CRON,
	RATELIMIT_CLEANUP_JOB,
} from "./jobs.ts";

/** Counts one request against `rule` on this instance's database, with the system clock. */
export function rateLimit(rule: RateLimitRule): Promise<RateLimitDecision> {
	return consumeRateLimit(rule, {
		database: db(),
		clock: () => Temporal.Now.instant(),
	});
}
