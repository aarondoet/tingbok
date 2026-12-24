-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_builtin_retention"."hold" (
	"protocol_id" text PRIMARY KEY,
	"reason" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_retention"."mark" (
	"dataset" text,
	"record_id" text,
	"state" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"seen_by" text,
	CONSTRAINT "mark_pkey" PRIMARY KEY("dataset","record_id"),
	CONSTRAINT "mark_state" CHECK ("state" IN ('marked', 'exempt'))
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_retention"."policy" (
	"dataset" text,
	"type_id" text DEFAULT '',
	"status" text DEFAULT '',
	"days" integer,
	CONSTRAINT "policy_pkey" PRIMARY KEY("dataset","type_id","status"),
	CONSTRAINT "policy_days" CHECK ("days" > 0)
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_retention"."run" (
	"id" text PRIMARY KEY,
	"state" text NOT NULL,
	"requested_by" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"lease_by" text,
	"lease_until" timestamp with time zone,
	"finished" jsonb NOT NULL,
	"cursor" text,
	"counts" jsonb NOT NULL,
	CONSTRAINT "run_state" CHECK ("state" IN ('running', 'done', 'failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "run_unfinished" ON "plugin_builtin_retention"."run" ("state") WHERE "state" = 'running';--> statement-breakpoint
CREATE INDEX "run_started_idx" ON "plugin_builtin_retention"."run" ("started_at");