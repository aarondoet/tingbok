CREATE SEQUENCE "public"."plugin_enable_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "plugin_activation" (
	"id" boolean PRIMARY KEY DEFAULT true,
	"epoch" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "plugin_activation_one_row" CHECK ("id")
);
--> statement-breakpoint
CREATE TABLE "plugin_state" (
	"plugin_id" text PRIMARY KEY,
	"enabled" boolean NOT NULL,
	"installed_version" text NOT NULL,
	"enable_seq" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_state_plugin_id" CHECK ("plugin_id" ~ '^[a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9-]*$'),
	CONSTRAINT "plugin_state_enable_seq" CHECK ("enable_seq" > 0)
);
