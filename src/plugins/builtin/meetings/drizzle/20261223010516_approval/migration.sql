CREATE TABLE "plugin_builtin_meetings"."approval" (
	"protocol_id" text PRIMARY KEY,
	"kind" text,
	"approved_on" text,
	"approving_protocol_id" text,
	"reference" text,
	"motion_id" text,
	"text_hash" text,
	"stale" boolean DEFAULT false NOT NULL,
	CONSTRAINT "approval_kind" CHECK ("kind" IS NULL OR "kind" IN ('meeting', 'circulation')),
	CONSTRAINT "approval_meeting_date" CHECK (("kind" = 'meeting') = ("approved_on" IS NOT NULL)),
	CONSTRAINT "approval_hash" CHECK ("kind" IS NULL OR "text_hash" IS NOT NULL),
	CONSTRAINT "approval_present" CHECK ("kind" IS NOT NULL OR "motion_id" IS NOT NULL),
	CONSTRAINT "approval_reference" CHECK ("reference" IS NULL OR ("kind" = 'circulation' AND char_length("reference") BETWEEN 1 AND 200)),
	CONSTRAINT "approval_approving_protocol" CHECK ("approving_protocol_id" IS NULL OR "kind" = 'meeting')
);
--> statement-breakpoint
CREATE INDEX "approval_motion_id" ON "plugin_builtin_meetings"."approval" ("motion_id");--> statement-breakpoint
CREATE INDEX "approval_approving_protocol_id" ON "plugin_builtin_meetings"."approval" ("approving_protocol_id");