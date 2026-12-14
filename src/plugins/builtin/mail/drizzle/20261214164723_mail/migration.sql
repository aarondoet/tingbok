-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_builtin_mail"."mail_delivery" (
	"id" text PRIMARY KEY,
	"idempotency_key" text NOT NULL UNIQUE,
	"kind" text NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"to_address" text NOT NULL,
	"subject" text NOT NULL,
	"body_text" text,
	"body_html" text,
	"attachments" jsonb,
	"locale" text,
	"access" text,
	"protocol_id" text,
	"type_id" text,
	"published_at" text,
	"person_id" text,
	"requested_by" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" text,
	"last_error" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	"sent_at" text,
	CONSTRAINT "mail_delivery_state" CHECK ("state" IN ('queued', 'sending', 'sent', 'failed', 'omitted', 'dry-run')),
	CONSTRAINT "mail_delivery_kind" CHECK ("kind" IN ('publish', 'send', 'test'))
);
--> statement-breakpoint
CREATE INDEX "mail_delivery_state_idx" ON "plugin_builtin_mail"."mail_delivery" ("state","next_attempt_at");--> statement-breakpoint
CREATE INDEX "mail_delivery_created_idx" ON "plugin_builtin_mail"."mail_delivery" ("created_at");