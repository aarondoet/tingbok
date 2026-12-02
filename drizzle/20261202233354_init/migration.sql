CREATE TABLE "schema_version" (
	"id" boolean PRIMARY KEY DEFAULT true,
	"compatible_from" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "schema_version_one_row" CHECK ("id")
);
--> statement-breakpoint
CREATE TABLE "instance_setting" (
	"key" text PRIMARY KEY,
	"value" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
