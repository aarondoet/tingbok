CREATE TABLE "plugin_setting" (
	"plugin_id" text,
	"scope" text,
	"scope_id" text DEFAULT '',
	"value" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_setting_pkey" PRIMARY KEY("plugin_id","scope","scope_id"),
	CONSTRAINT "plugin_setting_scope" CHECK (("scope" = 'global' AND "scope_id" = '') OR ("scope" = 'user' AND "scope_id" <> '')),
	CONSTRAINT "plugin_setting_plugin_id" CHECK ("plugin_id" ~ '^[a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9-]*$')
);
--> statement-breakpoint
ALTER TABLE "meeting_type" ADD COLUMN "plugin_config" jsonb DEFAULT '{}' NOT NULL;