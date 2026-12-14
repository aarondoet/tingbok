-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_builtin_attendance"."attendance" (
	"protocol_id" text,
	"position" integer,
	"person_id" text NOT NULL,
	"display_name" text NOT NULL,
	"from_time" text,
	"until_time" text,
	"role" text,
	CONSTRAINT "attendance_pkey" PRIMARY KEY("protocol_id","position")
);
--> statement-breakpoint
CREATE INDEX "attendance_person_id" ON "plugin_builtin_attendance"."attendance" ("person_id");