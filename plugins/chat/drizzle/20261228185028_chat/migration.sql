-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_tingbok_chat"."channel" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL UNIQUE,
	"kind" text NOT NULL,
	"address" text NOT NULL,
	"tag" text NOT NULL,
	"locale" text NOT NULL,
	CONSTRAINT "channel_kind" CHECK ("kind" in ('slack', 'apprise'))
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_chat"."message" (
	"id" text PRIMARY KEY,
	"occasion_key" text NOT NULL,
	"channel_id" text NOT NULL,
	"occasion" text NOT NULL,
	"state" text NOT NULL,
	"body" text,
	"attempts" integer NOT NULL,
	"due_at" text NOT NULL,
	"last_error" text,
	"created_at" text NOT NULL,
	CONSTRAINT "message_once" UNIQUE("channel_id","occasion_key"),
	CONSTRAINT "message_state" CHECK ("state" in ('queued', 'sent', 'failed', 'refused'))
);
--> statement-breakpoint
CREATE INDEX "message_created" ON "plugin_tingbok_chat"."message" ("created_at");--> statement-breakpoint
ALTER TABLE "plugin_tingbok_chat"."message" ADD CONSTRAINT "message_channel_id_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "plugin_tingbok_chat"."channel"("id") ON DELETE CASCADE;