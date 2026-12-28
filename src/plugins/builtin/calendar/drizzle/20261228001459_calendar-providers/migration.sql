CREATE TABLE "plugin_builtin_calendar"."sign_in" (
	"state_hash" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"scope" text NOT NULL,
	"provider" text NOT NULL,
	"account_id" text,
	"label" text NOT NULL,
	"sealed" text NOT NULL,
	"expires_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."account" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."account" ADD COLUMN "values" jsonb;--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."account" ADD COLUMN "secrets" jsonb;--> statement-breakpoint
CREATE INDEX "calendar_sign_in_expires_idx" ON "plugin_builtin_calendar"."sign_in" ("expires_at");--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."sign_in" ADD CONSTRAINT "sign_in_account_id_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "plugin_builtin_calendar"."account"("id") ON DELETE CASCADE;