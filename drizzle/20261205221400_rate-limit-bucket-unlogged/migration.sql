-- raw-sql: hand-written: the rate limiter's counters are short-lived, so the table is unlogged. drizzle-orm has no unlogged option.
ALTER TABLE "rate_limit_bucket" SET UNLOGGED;
