-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_tingbok_archive"."entry" (
	"target_id" text,
	"protocol_id" text,
	"base" text NOT NULL,
	"current" text,
	CONSTRAINT "entry_pkey" PRIMARY KEY("target_id","protocol_id"),
	CONSTRAINT "entry_base" UNIQUE("target_id","base")
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_archive"."target" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL UNIQUE,
	"kind" text NOT NULL,
	"address" text NOT NULL,
	"login" text NOT NULL,
	"secret" text NOT NULL,
	"version" text NOT NULL,
	"correction" text NOT NULL,
	"folder" text NOT NULL,
	"file" text NOT NULL,
	"tags" text[] NOT NULL,
	"correspondent" text NOT NULL,
	"document_type" text NOT NULL,
	"is_failing" boolean DEFAULT false NOT NULL,
	"recoveries" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "target_kind" CHECK ("kind" in ('webdav', 'paperless')),
	CONSTRAINT "target_version" CHECK ("version" in ('public', 'complete')),
	CONSTRAINT "target_correction" CHECK ("correction" in ('keep', 'replace'))
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_archive"."upload" (
	"id" text PRIMARY KEY,
	"target_id" text NOT NULL,
	"protocol_id" text NOT NULL,
	"moment" text NOT NULL,
	"version" text NOT NULL,
	"hash" text NOT NULL,
	"published_at" text NOT NULL,
	"state" text NOT NULL,
	"attempts" integer NOT NULL,
	"due_at" text NOT NULL,
	"last_error" text,
	"task" text,
	"place" text,
	"created_at" text NOT NULL,
	"sent_at" text,
	CONSTRAINT "upload_once" UNIQUE("target_id","protocol_id","hash"),
	CONSTRAINT "upload_state" CHECK ("state" in ('queued', 'sent', 'failed')),
	CONSTRAINT "upload_moment" CHECK ("moment" in ('published', 'approved', 'signed'))
);
--> statement-breakpoint
CREATE INDEX "upload_created" ON "plugin_tingbok_archive"."upload" ("created_at");--> statement-breakpoint
ALTER TABLE "plugin_tingbok_archive"."entry" ADD CONSTRAINT "entry_target_id_target_id_fkey" FOREIGN KEY ("target_id") REFERENCES "plugin_tingbok_archive"."target"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_archive"."upload" ADD CONSTRAINT "upload_entry" FOREIGN KEY ("target_id","protocol_id") REFERENCES "plugin_tingbok_archive"."entry"("target_id","protocol_id") ON DELETE CASCADE;