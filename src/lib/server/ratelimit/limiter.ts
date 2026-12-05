/**
 * The core rate limiter (SPEC §10.2, P2-13): fixed windows counted in PostgreSQL, so a limit holds
 * across every instance. Each check is one atomic upsert on the key's row in `rate_limit_bucket`;
 * no process keeps a count. Every request counts, including the rejected ones.
 *
 * Keys are namespaced by the caller (`api:user:<id>`, `mail:<address>`). A key has one window
 * length: a key used with another length starts a fresh window on each change. Call the limiter
 * outside the business transaction, so that a rolled-back request still counts.
 */
import { lt, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { rateLimitBucket } from "../db/schema/rate-limit.ts";
import { Temporal } from "#lib/time/temporal.ts";

/** The longest window. Rows older than this can no longer belong to an open window. */
export const MAX_WINDOW_SECONDS = 86_400;

const MAX_KEY_LENGTH = 200;
const MAX_COUNT = 2_147_483_647;

export type RateLimitRule = {
	/** Identifies the counted resource, namespaced by the caller. 1 to 200 characters. */
	key: string;
	/** Requests allowed per window; the request that exceeds it is rejected. */
	limit: number;
	/** The window length, in whole seconds (1 to `MAX_WINDOW_SECONDS`). */
	windowSeconds: number;
};

export type RateLimitDecision = {
	allowed: boolean;
	/** Requests counted in the window, this one included. */
	count: number;
	limit: number;
	remaining: number;
	/** When the window ends and the count starts again. */
	resetAt: Temporal.Instant;
	/** Whole seconds until `resetAt`, at least 1 (for a `Retry-After` header). */
	retryAfterSeconds: number;
};

export type RateLimitDeps = {
	database: Database;
	clock: () => Temporal.Instant;
};

/** Throws a `RangeError` for a rule the table cannot hold; a rule is a constant in the code. */
export function checkRule({ key, limit, windowSeconds }: RateLimitRule): void {
	if (key.length < 1 || key.length > MAX_KEY_LENGTH) {
		throw new RangeError(
			`A rate limit key is 1 to ${MAX_KEY_LENGTH} characters`,
		);
	}
	if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_COUNT) {
		throw new RangeError("A rate limit allows at least one request");
	}
	if (
		!Number.isSafeInteger(windowSeconds) ||
		windowSeconds < 1 ||
		windowSeconds > MAX_WINDOW_SECONDS
	) {
		throw new RangeError(
			`A rate limit window is 1 to ${MAX_WINDOW_SECONDS} whole seconds`,
		);
	}
}

/** The start of the fixed window that `now` falls into: whole multiples of `windowSeconds` since the epoch. */
export function windowStartOf(
	now: Temporal.Instant,
	windowSeconds: number,
): Temporal.Instant {
	const seconds = Math.floor(now.epochMilliseconds / 1000);
	// Math.floor, not %: a negative remainder would move instants before 1970 into the next window.
	const start = Math.floor(seconds / windowSeconds) * windowSeconds;
	return Temporal.Instant.fromEpochMilliseconds(start * 1000);
}

/** Counts one request against `rule` and says whether it is within the limit. */
export async function consumeRateLimit(
	rule: RateLimitRule,
	{ database, clock }: RateLimitDeps,
): Promise<RateLimitDecision> {
	checkRule(rule);
	const now = clock();
	const windowStart = windowStartOf(now, rule.windowSeconds);
	// raw-sql: the upsert reads the proposed row's window (excluded) and continues or restarts the count in one statement; ON CONFLICT has no typed helper for either, and the statement is atomic, so concurrent requests cannot lose an increment.
	const [row] = await database
		.insert(rateLimitBucket)
		.values({ key: rule.key, windowStart, count: 1 })
		.onConflictDoUpdate({
			target: rateLimitBucket.key,
			set: {
				windowStart: sql`excluded."window_start"`,
				count: sql`CASE WHEN ${rateLimitBucket.windowStart} = excluded."window_start" THEN ${rateLimitBucket.count} + 1 ELSE 1 END`,
			},
		})
		.returning({ count: rateLimitBucket.count });
	if (!row)
		throw new Error(`The rate limit row for ${rule.key} was not written`);
	const resetAt = windowStart.add({ seconds: rule.windowSeconds });
	const retryAfterSeconds = Math.max(
		1,
		Math.ceil((resetAt.epochMilliseconds - now.epochMilliseconds) / 1000),
	);
	return {
		allowed: row.count <= rule.limit,
		count: row.count,
		limit: rule.limit,
		remaining: Math.max(0, rule.limit - row.count),
		resetAt,
		retryAfterSeconds,
	};
}

/**
 * Deletes the rows whose window started more than `MAX_WINDOW_SECONDS` ago. Such a window has ended
 * for every rule the limiter accepts, so no open window loses its count. Returns the rows deleted.
 */
export async function cleanupRateLimits({
	database,
	clock,
}: RateLimitDeps): Promise<number> {
	const cutoff = clock().subtract({ seconds: MAX_WINDOW_SECONDS });
	const deleted = await database
		.delete(rateLimitBucket)
		.where(lt(rateLimitBucket.windowStart, cutoff))
		.returning({ key: rateLimitBucket.key });
	return deleted.length;
}
