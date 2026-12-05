import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text } from "drizzle-orm/pg-core";
import { instantTz } from "../types.ts";

/*
 * The core rate limiter's counters (SPEC §10.2). One row per key holds the key's current
 * fixed window: `window_start` is where that window began, and `count` the requests in it. When a
 * key's window has moved on, its row starts again at 1. The migration makes the table unlogged:
 * the counts are short-lived, and losing them in a crash only resets the limits.
 */
// raw-sql: check constraints express the bounds of the key and the count, which Drizzle has no helper for.
export const rateLimitBucket = pgTable(
	"rate_limit_bucket",
	{
		key: text("key").primaryKey(),
		windowStart: instantTz("window_start").notNull(),
		count: integer("count").notNull(),
	},
	(table) => [
		index("rate_limit_bucket_window_start_idx").on(table.windowStart),
		check("rate_limit_bucket_count", sql`${table.count} >= 1`),
		check("rate_limit_bucket_key", sql`length(${table.key}) BETWEEN 1 AND 200`),
	],
);
