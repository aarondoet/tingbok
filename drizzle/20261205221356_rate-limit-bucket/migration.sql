CREATE TABLE "rate_limit_bucket" (
	"key" text PRIMARY KEY,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "rate_limit_bucket_count" CHECK ("count" >= 1),
	CONSTRAINT "rate_limit_bucket_key" CHECK (length("key") BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE INDEX "rate_limit_bucket_window_start_idx" ON "rate_limit_bucket" ("window_start");