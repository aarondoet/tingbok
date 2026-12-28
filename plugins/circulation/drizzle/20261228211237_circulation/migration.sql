-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_tingbok_circulation"."file" (
	"id" text PRIMARY KEY,
	"resolution_id" text NOT NULL,
	"name" text NOT NULL,
	"size" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_circulation"."kind" (
	"id" text PRIMARY KEY,
	"type_id" text NOT NULL,
	"terms" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_circulation"."participant" (
	"id" text PRIMARY KEY,
	"resolution_id" text NOT NULL,
	"person_id" text NOT NULL,
	"current_id" text NOT NULL,
	"weight" double precision NOT NULL,
	"token" text,
	"token_hash" text UNIQUE,
	"via_link" boolean DEFAULT false NOT NULL,
	"comment" text,
	CONSTRAINT "participant_once" UNIQUE("resolution_id","person_id")
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_circulation"."resolution" (
	"id" text PRIMARY KEY,
	"number" integer UNIQUE GENERATED ALWAYS AS IDENTITY (sequence name "plugin_tingbok_circulation"."resolution_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"type_id" text NOT NULL,
	"kind_id" text,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"state" text NOT NULL,
	"approves" text,
	"deadline" text NOT NULL,
	"created_at" text NOT NULL,
	"terms" jsonb,
	"time_zone" text,
	"started_by" text,
	"ballot_id" text,
	"closed_at" text,
	"result" jsonb,
	"motion_id" text,
	"inserted_in" text,
	"recorded_in" text,
	CONSTRAINT "resolution_state" CHECK ("state" in ('draft', 'open', 'accepted', 'declined', 'invalid', 'withdrawn'))
);
--> statement-breakpoint
CREATE INDEX "file_resolution" ON "plugin_tingbok_circulation"."file" ("resolution_id");--> statement-breakpoint
CREATE INDEX "kind_type" ON "plugin_tingbok_circulation"."kind" ("type_id");--> statement-breakpoint
CREATE INDEX "participant_current" ON "plugin_tingbok_circulation"."participant" ("current_id");--> statement-breakpoint
CREATE INDEX "resolution_type" ON "plugin_tingbok_circulation"."resolution" ("type_id","state");--> statement-breakpoint
CREATE INDEX "resolution_recorded" ON "plugin_tingbok_circulation"."resolution" ("recorded_in");--> statement-breakpoint
ALTER TABLE "plugin_tingbok_circulation"."file" ADD CONSTRAINT "file_resolution_id_resolution_id_fkey" FOREIGN KEY ("resolution_id") REFERENCES "plugin_tingbok_circulation"."resolution"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_circulation"."participant" ADD CONSTRAINT "participant_resolution_id_resolution_id_fkey" FOREIGN KEY ("resolution_id") REFERENCES "plugin_tingbok_circulation"."resolution"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_circulation"."resolution" ADD CONSTRAINT "resolution_kind_id_kind_id_fkey" FOREIGN KEY ("kind_id") REFERENCES "plugin_tingbok_circulation"."kind"("id") ON DELETE SET NULL;