CREATE SEQUENCE "public"."audit_log_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"seq" bigint DEFAULT 0 NOT NULL UNIQUE,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_id" text,
	"action" text NOT NULL,
	"target_kind" text,
	"target_id" text,
	"metadata" jsonb DEFAULT '{}' NOT NULL,
	"ip" inet,
	"user_agent" text,
	"request_id" text,
	"prev_hash" text DEFAULT '' NOT NULL,
	"hash" text DEFAULT '' NOT NULL,
	CONSTRAINT "audit_log_actor_kind" CHECK ("actor_kind" IN ('user', 'token', 'system', 'plugin', 'anonymous')),
	CONSTRAINT "audit_log_action" CHECK ("action" ~ '^[^:\s]+:\S+$')
);
--> statement-breakpoint
CREATE TABLE "audit_purge_login" (
	"id" boolean PRIMARY KEY DEFAULT true,
	"login" text NOT NULL,
	CONSTRAINT "audit_purge_login_one_row" CHECK ("id")
);
--> statement-breakpoint
CREATE INDEX "audit_log_at_idx" ON "audit_log" ("at");--> statement-breakpoint
CREATE INDEX "audit_log_action_idx" ON "audit_log" ("action","seq");