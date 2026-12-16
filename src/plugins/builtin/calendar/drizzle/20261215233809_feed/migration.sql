CREATE TABLE "plugin_builtin_calendar"."feed_token" (
	"user_id" text PRIMARY KEY,
	"token_hash" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_feed_token_hash_idx" ON "plugin_builtin_calendar"."feed_token" ("token_hash");