-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_tingbok_signatures"."request" (
	"id" text PRIMARY KEY,
	"protocol_id" text NOT NULL,
	"type_id" text NOT NULL,
	"type_name" text NOT NULL,
	"date" text NOT NULL,
	"published_at" text NOT NULL,
	"public_hash" text NOT NULL,
	"internal_hash" text,
	"roles" jsonb NOT NULL,
	"level" text NOT NULL,
	"needs_approval" boolean NOT NULL,
	"created_at" text NOT NULL,
	"opened_at" text,
	"signed_at" text,
	"voided_at" text
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_signatures"."signature" (
	"id" text PRIMARY KEY,
	"request_id" text NOT NULL,
	"role_id" text NOT NULL,
	"person_id" text NOT NULL,
	"current_id" text NOT NULL,
	"name" text,
	"at" text NOT NULL,
	CONSTRAINT "signature_role" UNIQUE("request_id","role_id"),
	CONSTRAINT "signature_person" UNIQUE("request_id","person_id")
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_signatures"."type_settings" (
	"type_id" text PRIMARY KEY,
	"roles" jsonb NOT NULL,
	"level" text NOT NULL,
	"needs_approval" boolean NOT NULL,
	"remind_days" integer NOT NULL,
	"since" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "request_current" ON "plugin_tingbok_signatures"."request" ("protocol_id") WHERE "voided_at" is null;--> statement-breakpoint
CREATE INDEX "request_protocol" ON "plugin_tingbok_signatures"."request" ("protocol_id");--> statement-breakpoint
CREATE INDEX "request_type" ON "plugin_tingbok_signatures"."request" ("type_id");--> statement-breakpoint
CREATE INDEX "signature_current" ON "plugin_tingbok_signatures"."signature" ("current_id");--> statement-breakpoint
ALTER TABLE "plugin_tingbok_signatures"."signature" ADD CONSTRAINT "signature_request_id_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "plugin_tingbok_signatures"."request"("id") ON DELETE CASCADE;