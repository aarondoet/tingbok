CREATE TABLE "meeting_type" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"anonymous_read" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meeting_type_access" (
	"type_id" uuid,
	"level" text,
	"group_name" text,
	CONSTRAINT "meeting_type_access_pkey" PRIMARY KEY("type_id","level","group_name"),
	CONSTRAINT "meeting_type_access_level" CHECK ("level" IN ('public', 'internal', 'editorial', 'manage'))
);
--> statement-breakpoint
ALTER TABLE "meeting_type_access" ADD CONSTRAINT "meeting_type_access_type_id_meeting_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "meeting_type"("id") ON DELETE CASCADE;