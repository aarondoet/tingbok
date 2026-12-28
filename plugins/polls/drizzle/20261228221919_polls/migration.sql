-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_tingbok_polls"."participant" (
	"id" text PRIMARY KEY,
	"poll_id" text NOT NULL,
	"person_id" text,
	"address" text,
	"name" text,
	"token" text,
	"token_hash" text UNIQUE,
	"via_link" boolean DEFAULT false NOT NULL,
	"answers" jsonb
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_polls"."poll" (
	"id" text PRIMARY KEY,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"owner_id" text NOT NULL,
	"options" jsonb NOT NULL,
	"time_zone" text NOT NULL,
	"anonymous" boolean NOT NULL,
	"multiple" boolean NOT NULL,
	"open" boolean NOT NULL,
	"deadline" text,
	"created_at" text NOT NULL,
	"token" text,
	"token_hash" text UNIQUE,
	"ballot_id" text,
	"ended_at" text,
	"counts" jsonb,
	"chosen" text,
	"outcome" jsonb,
	CONSTRAINT "poll_kind" CHECK ("kind" in ('dates', 'question')),
	CONSTRAINT "poll_anonymous" CHECK (not "anonymous" or ("kind" = 'question' and not "multiple" and not "open" and "token_hash" is null))
);
--> statement-breakpoint
CREATE INDEX "participant_poll" ON "plugin_tingbok_polls"."participant" ("poll_id");--> statement-breakpoint
CREATE INDEX "participant_person" ON "plugin_tingbok_polls"."participant" ("person_id");--> statement-breakpoint
CREATE INDEX "poll_owner" ON "plugin_tingbok_polls"."poll" ("owner_id");--> statement-breakpoint
ALTER TABLE "plugin_tingbok_polls"."participant" ADD CONSTRAINT "participant_poll_id_poll_id_fkey" FOREIGN KEY ("poll_id") REFERENCES "plugin_tingbok_polls"."poll"("id") ON DELETE CASCADE;