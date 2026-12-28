CREATE TABLE "plugin_builtin_motions"."motion_outside" (
	"motion_id" text PRIMARY KEY,
	"plugin_id" text NOT NULL,
	"key" text NOT NULL,
	"type_id" text NOT NULL,
	"decided_at" text NOT NULL,
	"status" text NOT NULL,
	"rationale" text,
	"votes" jsonb,
	"category" text,
	"proposers" text[],
	"tags" text[],
	"body" text NOT NULL,
	"recorded_in" text,
	CONSTRAINT "motion_outside_key" UNIQUE("plugin_id","key")
);
--> statement-breakpoint
ALTER TABLE "plugin_builtin_motions"."motion" ALTER COLUMN "origin_protocol_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "plugin_builtin_motions"."motion_issued" ALTER COLUMN "protocol_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "motion_outside_recorded_in" ON "plugin_builtin_motions"."motion_outside" ("recorded_in");