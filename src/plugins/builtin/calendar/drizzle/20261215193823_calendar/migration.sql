-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_builtin_calendar"."account" (
	"id" text PRIMARY KEY,
	"scope" text NOT NULL,
	"owner_id" text,
	"label" text NOT NULL,
	"server_url" text NOT NULL,
	"username" text NOT NULL,
	"sealed_password" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "calendar_account_scope" CHECK ("scope" IN ('user', 'shared')),
	CONSTRAINT "calendar_account_owner" CHECK (("scope" = 'user') = ("owner_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_calendar"."calendar" (
	"id" text PRIMARY KEY,
	"account_id" text NOT NULL,
	"owner_id" text,
	"href" text NOT NULL,
	"display_name" text NOT NULL,
	"ctag" text,
	"pull" boolean DEFAULT false NOT NULL,
	"push" boolean DEFAULT false NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "calendar_default_push" CHECK (NOT "is_default" OR ("push" AND "owner_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_calendar"."kind_setting" (
	"user_id" text,
	"kind_key" text,
	"enabled" boolean NOT NULL,
	"calendar_id" text,
	"updated_at" text NOT NULL,
	CONSTRAINT "kind_setting_pkey" PRIMARY KEY("user_id","kind_key")
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_calendar"."link" (
	"id" text PRIMARY KEY,
	"source_key" text NOT NULL,
	"calendar_id" text NOT NULL,
	"uid" text NOT NULL,
	"href" text,
	"etag" text,
	"last_pushed_hash" text,
	"state" text DEFAULT 'synced' NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "calendar_link_state" CHECK ("state" IN ('synced', 'externally_modified', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_calendar"."source_event" (
	"source_key" text PRIMARY KEY,
	"plugin_id" text NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"audience" jsonb NOT NULL,
	"context" jsonb,
	"payload_hash" text NOT NULL,
	"removed" boolean DEFAULT false NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_calendar"."task" (
	"id" text PRIMARY KEY,
	"source_key" text NOT NULL,
	"calendar_id" text NOT NULL,
	"kind" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "calendar_task_kind" CHECK ("kind" IN ('put', 'delete'))
);
--> statement-breakpoint
CREATE INDEX "calendar_account_owner_idx" ON "plugin_builtin_calendar"."account" ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_href_idx" ON "plugin_builtin_calendar"."calendar" ("account_id","href");--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_default_idx" ON "plugin_builtin_calendar"."calendar" ("owner_id") WHERE "is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_link_target_idx" ON "plugin_builtin_calendar"."link" ("source_key","calendar_id");--> statement-breakpoint
CREATE INDEX "calendar_source_kind_idx" ON "plugin_builtin_calendar"."source_event" ("plugin_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_task_target_idx" ON "plugin_builtin_calendar"."task" ("source_key","calendar_id");--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."calendar" ADD CONSTRAINT "calendar_account_id_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "plugin_builtin_calendar"."account"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."kind_setting" ADD CONSTRAINT "kind_setting_calendar_id_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "plugin_builtin_calendar"."calendar"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."link" ADD CONSTRAINT "link_source_key_source_event_source_key_fkey" FOREIGN KEY ("source_key") REFERENCES "plugin_builtin_calendar"."source_event"("source_key");--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."link" ADD CONSTRAINT "link_calendar_id_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "plugin_builtin_calendar"."calendar"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."task" ADD CONSTRAINT "task_source_key_source_event_source_key_fkey" FOREIGN KEY ("source_key") REFERENCES "plugin_builtin_calendar"."source_event"("source_key");--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."task" ADD CONSTRAINT "task_calendar_id_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "plugin_builtin_calendar"."calendar"("id") ON DELETE CASCADE;