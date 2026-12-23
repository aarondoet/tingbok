CREATE TABLE "instance_export" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"state" text DEFAULT 'queued' NOT NULL,
	"requested_by" uuid,
	"requested_at" timestamp with time zone NOT NULL,
	"run_id" uuid,
	"finished_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"file_id" uuid UNIQUE,
	"claim_id" uuid,
	"claim_until" timestamp with time zone,
	CONSTRAINT "instance_export_state" CHECK ("state" IN ('queued', 'running', 'ready', 'downloading', 'downloaded', 'expired', 'failed')),
	CONSTRAINT "instance_export_file" CHECK (("state" IN ('ready', 'downloading')) = ("file_id" IS NOT NULL)),
	CONSTRAINT "instance_export_expiry" CHECK ("file_id" IS NULL OR "expires_at" IS NOT NULL),
	CONSTRAINT "instance_export_claim" CHECK (("state" = 'downloading') = ("claim_id" IS NOT NULL) AND ("claim_id" IS NULL) = ("claim_until" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "instance_export_one_active" ON "instance_export" ((true)) WHERE "state" IN ('queued', 'running');--> statement-breakpoint
CREATE INDEX "instance_export_requested_at" ON "instance_export" ("requested_at");--> statement-breakpoint
ALTER TABLE "instance_export" ADD CONSTRAINT "instance_export_requested_by_user_id_fkey" FOREIGN KEY ("requested_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "instance_export" ADD CONSTRAINT "instance_export_file_id_stored_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_file"("id");