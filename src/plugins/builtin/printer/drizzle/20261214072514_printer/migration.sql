-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_builtin_printer"."print_job" (
	"id" text PRIMARY KEY,
	"protocol_id" text,
	"block_ref" text,
	"version" text,
	"printer_id" text NOT NULL,
	"printer_uri" text NOT NULL,
	"printer_name" text NOT NULL,
	"requested_by" text,
	"job_name" text NOT NULL,
	"options" jsonb NOT NULL,
	"file_key" text,
	"state" text DEFAULT 'queued' NOT NULL,
	"printer_job_id" integer,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "print_job_state" CHECK ("state" IN ('queued', 'submitting', 'submitted', 'completed', 'aborted', 'canceled', 'failed', 'unknown'))
);
--> statement-breakpoint
CREATE INDEX "print_job_requested_by_idx" ON "plugin_builtin_printer"."print_job" ("requested_by","created_at");--> statement-breakpoint
CREATE INDEX "print_job_state_idx" ON "plugin_builtin_printer"."print_job" ("state");