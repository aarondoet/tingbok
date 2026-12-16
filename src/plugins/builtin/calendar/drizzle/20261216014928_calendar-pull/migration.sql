CREATE TABLE "plugin_builtin_calendar"."calendar_event" (
	"id" text PRIMARY KEY,
	"calendar_id" text NOT NULL,
	"href" text NOT NULL,
	"recurrence_key" text DEFAULT '' NOT NULL,
	"uid" text NOT NULL,
	"etag" text,
	"ical" text NOT NULL,
	"summary" text NOT NULL,
	"location" text,
	"status" text NOT NULL,
	"all_day" boolean NOT NULL,
	"start_wall" text NOT NULL,
	"end_wall" text,
	"tzid" text,
	"recurs" boolean DEFAULT false NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."calendar" ADD COLUMN "sync_token" text;--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."calendar" ADD COLUMN "pulled_at" text;--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_event_target_idx" ON "plugin_builtin_calendar"."calendar_event" ("calendar_id","href","recurrence_key");--> statement-breakpoint
CREATE INDEX "calendar_event_calendar_start_idx" ON "plugin_builtin_calendar"."calendar_event" ("calendar_id","start_wall");--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."calendar_event" ADD CONSTRAINT "calendar_event_calendar_id_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "plugin_builtin_calendar"."calendar"("id") ON DELETE CASCADE;