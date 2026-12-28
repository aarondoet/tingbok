CREATE TABLE "plugin_builtin_calendar"."attendee" (
	"id" text PRIMARY KEY,
	"source_key" text NOT NULL,
	"position" integer NOT NULL,
	"person_id" text,
	"address" text,
	"name" text,
	"reply" text,
	"replied_at" text,
	"token_hash" text NOT NULL,
	"token" text NOT NULL,
	"told" text,
	"removed" boolean DEFAULT false NOT NULL,
	"created_at" text NOT NULL,
	CONSTRAINT "calendar_attendee_who" CHECK (("person_id" IS NULL) <> ("address" IS NULL)),
	CONSTRAINT "calendar_attendee_reply" CHECK ("reply" IN ('accepted', 'declined', 'tentative'))
);
--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."source_event" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."source_event" ADD COLUMN "calendar_id" text;--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."source_event" ADD COLUMN "created_by" text;--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_attendee_person_idx" ON "plugin_builtin_calendar"."attendee" ("source_key","person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_attendee_address_idx" ON "plugin_builtin_calendar"."attendee" ("source_key","address");--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_attendee_token_idx" ON "plugin_builtin_calendar"."attendee" ("token_hash");--> statement-breakpoint
CREATE INDEX "calendar_attendee_who_idx" ON "plugin_builtin_calendar"."attendee" ("person_id");--> statement-breakpoint
CREATE INDEX "calendar_source_creator_idx" ON "plugin_builtin_calendar"."source_event" ("created_by");--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."attendee" ADD CONSTRAINT "attendee_source_key_source_event_source_key_fkey" FOREIGN KEY ("source_key") REFERENCES "plugin_builtin_calendar"."source_event"("source_key") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."source_event" ADD CONSTRAINT "source_event_calendar_id_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "plugin_builtin_calendar"."calendar"("id") ON DELETE SET NULL;