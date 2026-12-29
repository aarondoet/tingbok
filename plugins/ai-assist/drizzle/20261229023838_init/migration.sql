-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_tingbok_ai-assist"."confirmation" (
	"user_id" text PRIMARY KEY,
	"notice" text NOT NULL,
	"at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_ai-assist"."part" (
	"recording_id" text,
	"number" integer,
	"pieces" integer NOT NULL,
	"type" text NOT NULL,
	"is_heard" boolean DEFAULT false NOT NULL,
	CONSTRAINT "part_pkey" PRIMARY KEY("recording_id","number")
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_ai-assist"."passage" (
	"recording_id" text,
	"part" integer,
	"place" integer,
	"at" integer NOT NULL,
	"text" text NOT NULL,
	CONSTRAINT "passage_pkey" PRIMARY KEY("recording_id","part","place")
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_ai-assist"."recording" (
	"id" text PRIMARY KEY,
	"protocol_id" text NOT NULL,
	"type_id" text NOT NULL,
	"name" text NOT NULL,
	"size" text NOT NULL,
	"seconds" integer NOT NULL,
	"parts" integer NOT NULL,
	"user_id" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_ai-assist"."service" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL UNIQUE,
	"address" text NOT NULL,
	"secret" text NOT NULL,
	"text_model" text NOT NULL,
	"speech_model" text NOT NULL,
	"allows_internal" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_ai-assist"."start" (
	"protocol_id" text,
	"anchor" text,
	"title" text NOT NULL,
	"recording_id" text NOT NULL,
	"part" integer NOT NULL,
	"place" integer NOT NULL,
	CONSTRAINT "start_pkey" PRIMARY KEY("protocol_id","anchor")
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_ai-assist"."suggestion" (
	"id" text PRIMARY KEY,
	"protocol_id" text NOT NULL,
	"type_id" text NOT NULL,
	"anchor" text NOT NULL,
	"title" text NOT NULL,
	"source" text NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"user_id" text NOT NULL,
	"created_at" text NOT NULL,
	CONSTRAINT "suggestion_item" UNIQUE("protocol_id","anchor"),
	CONSTRAINT "suggestion_source" CHECK ("source" in ('transcript', 'notes'))
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_ai-assist"."task" (
	"id" text PRIMARY KEY,
	"kind" text NOT NULL,
	"protocol_id" text NOT NULL,
	"recording_id" text,
	"part" integer,
	"suggestion_id" text,
	"step" integer DEFAULT 0 NOT NULL,
	"is_failed" boolean DEFAULT false NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"claims" integer DEFAULT 0 NOT NULL,
	"due_at" text NOT NULL,
	"last_error" text,
	CONSTRAINT "task_kind" CHECK ("kind" in ('hear', 'assign', 'write'))
);
--> statement-breakpoint
CREATE INDEX "recording_protocol" ON "plugin_tingbok_ai-assist"."recording" ("protocol_id");--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ai-assist"."part" ADD CONSTRAINT "part_recording_id_recording_id_fkey" FOREIGN KEY ("recording_id") REFERENCES "plugin_tingbok_ai-assist"."recording"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ai-assist"."passage" ADD CONSTRAINT "passage_part" FOREIGN KEY ("recording_id","part") REFERENCES "plugin_tingbok_ai-assist"."part"("recording_id","number") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ai-assist"."start" ADD CONSTRAINT "start_passage" FOREIGN KEY ("recording_id","part","place") REFERENCES "plugin_tingbok_ai-assist"."passage"("recording_id","part","place") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ai-assist"."task" ADD CONSTRAINT "task_recording_id_recording_id_fkey" FOREIGN KEY ("recording_id") REFERENCES "plugin_tingbok_ai-assist"."recording"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ai-assist"."task" ADD CONSTRAINT "task_suggestion_id_suggestion_id_fkey" FOREIGN KEY ("suggestion_id") REFERENCES "plugin_tingbok_ai-assist"."suggestion"("id") ON DELETE CASCADE;