ALTER TABLE "meeting_type" ADD COLUMN "name" text NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_type" ADD COLUMN "short_name" text NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_type" ADD COLUMN "indexing" text DEFAULT 'inherit' NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_type" ADD COLUMN "recurrence" jsonb;--> statement-breakpoint
ALTER TABLE "meeting_type" ADD COLUMN "default_start_time" time without time zone;--> statement-breakpoint
ALTER TABLE "meeting_type" ADD COLUMN "default_duration" interval;--> statement-breakpoint
ALTER TABLE "meeting_type" ADD COLUMN "agenda_start" jsonb DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_type" ADD COLUMN "agenda_end" jsonb DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_type" ADD COLUMN "fields" jsonb DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_type" ADD COLUMN "rules" jsonb DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_type" ADD CONSTRAINT "meeting_type_name_key" UNIQUE("name");--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_type_short_name_lower" ON "meeting_type" (lower("short_name"));--> statement-breakpoint
ALTER TABLE "meeting_type" ADD CONSTRAINT "meeting_type_name" CHECK (length("name") BETWEEN 1 AND 80);--> statement-breakpoint
ALTER TABLE "meeting_type" ADD CONSTRAINT "meeting_type_short_name" CHECK ("short_name" ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,15}$');--> statement-breakpoint
ALTER TABLE "meeting_type" ADD CONSTRAINT "meeting_type_indexing" CHECK ("indexing" IN ('inherit', 'index', 'noindex'));--> statement-breakpoint
ALTER TABLE "meeting_type" ADD CONSTRAINT "meeting_type_default_duration" CHECK ("default_duration" IS NULL OR "default_duration" > interval '0');--> statement-breakpoint
ALTER TABLE "meeting_type" ADD CONSTRAINT "meeting_type_json_shapes" CHECK (("recurrence" IS NULL OR jsonb_typeof("recurrence") = 'object') AND jsonb_typeof("agenda_start") = 'array' AND jsonb_typeof("agenda_end") = 'array' AND jsonb_typeof("fields") = 'array' AND jsonb_typeof("rules") = 'array');