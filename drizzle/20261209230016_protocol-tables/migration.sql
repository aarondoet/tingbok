CREATE TABLE "agenda_item" (
	"protocol_id" uuid,
	"position" integer,
	"title" text NOT NULL,
	"internal" boolean DEFAULT false NOT NULL,
	"internal_title" text,
	"anchor" text NOT NULL,
	"start_offset" integer NOT NULL,
	CONSTRAINT "agenda_item_pkey" PRIMARY KEY("protocol_id","position"),
	CONSTRAINT "agenda_item_position" CHECK ("position" >= 0),
	CONSTRAINT "agenda_item_start_offset" CHECK ("start_offset" >= 0),
	CONSTRAINT "agenda_item_internal_title" CHECK ("internal_title" IS NULL OR "internal"),
	CONSTRAINT "agenda_item_internal_anchor" CHECK (NOT "internal" OR "anchor" ~ '^internal-[0-9]+$')
);
--> statement-breakpoint
CREATE TABLE "protocol" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"slug" text NOT NULL UNIQUE,
	"type_id" uuid NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"starts_at_local" timestamp without time zone,
	"ends_at_local" timestamp without time zone,
	"date_only" boolean DEFAULT false NOT NULL,
	"agenda_locked_at" timestamp with time zone,
	"drafted_at" timestamp with time zone,
	"compiled_at" timestamp with time zone,
	"compiled_up_to_id" uuid,
	"published_at" timestamp with time zone,
	"published_by" uuid,
	"published_markdown" text,
	"published_markdown_public" text,
	"has_internal" boolean DEFAULT false NOT NULL,
	"indexing" text DEFAULT 'inherit' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "protocol_slug" CHECK ("slug" ~ '^[a-z0-9][a-z0-9-]*-[0-9]{4}-[0-9]{2}-[0-9]{2}(-[0-9]+)?$'),
	CONSTRAINT "protocol_status" CHECK ("status" IN ('planned', 'in-progress', 'draft', 'publishing', 'published')),
	CONSTRAINT "protocol_indexing" CHECK ("indexing" IN ('inherit', 'index', 'noindex')),
	CONSTRAINT "protocol_version" CHECK ("version" >= 1),
	CONSTRAINT "protocol_drafted" CHECK ("status" IN ('planned', 'in-progress') OR "drafted_at" IS NOT NULL),
	CONSTRAINT "protocol_published" CHECK ("status" <> 'published' OR ("published_at" IS NOT NULL AND "published_markdown" IS NOT NULL AND "published_markdown_public" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "protocol_attachment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"protocol_id" uuid NOT NULL,
	"name" text NOT NULL,
	"access" text NOT NULL,
	"file_id" uuid NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "protocol_attachment_name" CHECK ("name" <> ''),
	CONSTRAINT "protocol_attachment_access" CHECK ("access" IN ('public', 'internal'))
);
--> statement-breakpoint
CREATE TABLE "protocol_export" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"protocol_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"access" text NOT NULL,
	"file_id" uuid NOT NULL,
	"template_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "protocol_export_kind" CHECK ("kind" ~ '^[a-zA-Z][a-zA-Z0-9:/._-]*$' AND length("kind") <= 200),
	CONSTRAINT "protocol_export_access" CHECK ("access" IN ('public', 'internal')),
	CONSTRAINT "protocol_export_template_version" CHECK ("template_version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "rule_run" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"rule" text NOT NULL,
	"protocol_id" uuid NOT NULL,
	"fired_at" timestamp with time zone NOT NULL,
	"result" jsonb NOT NULL,
	CONSTRAINT "rule_run_rule" CHECK (length("rule") BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agenda_item_anchor" ON "agenda_item" ("protocol_id","anchor");--> statement-breakpoint
CREATE INDEX "protocol_type_starts_idx" ON "protocol" ("type_id","starts_at_local");--> statement-breakpoint
CREATE UNIQUE INDEX "protocol_attachment_name_lower" ON "protocol_attachment" ("protocol_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "protocol_export_unique" ON "protocol_export" ("protocol_id","kind","access");--> statement-breakpoint
CREATE UNIQUE INDEX "rule_run_rule_protocol" ON "rule_run" ("rule","protocol_id");--> statement-breakpoint
ALTER TABLE "agenda_item" ADD CONSTRAINT "agenda_item_protocol_id_protocol_id_fkey" FOREIGN KEY ("protocol_id") REFERENCES "protocol"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "protocol" ADD CONSTRAINT "protocol_type_id_meeting_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "meeting_type"("id");--> statement-breakpoint
ALTER TABLE "protocol" ADD CONSTRAINT "protocol_published_by_user_id_fkey" FOREIGN KEY ("published_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "protocol" ADD CONSTRAINT "protocol_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "protocol_attachment" ADD CONSTRAINT "protocol_attachment_protocol_id_protocol_id_fkey" FOREIGN KEY ("protocol_id") REFERENCES "protocol"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "protocol_attachment" ADD CONSTRAINT "protocol_attachment_file_id_stored_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_file"("id");--> statement-breakpoint
ALTER TABLE "protocol_attachment" ADD CONSTRAINT "protocol_attachment_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "protocol_export" ADD CONSTRAINT "protocol_export_protocol_id_protocol_id_fkey" FOREIGN KEY ("protocol_id") REFERENCES "protocol"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "protocol_export" ADD CONSTRAINT "protocol_export_file_id_stored_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_file"("id");--> statement-breakpoint
ALTER TABLE "rule_run" ADD CONSTRAINT "rule_run_protocol_id_protocol_id_fkey" FOREIGN KEY ("protocol_id") REFERENCES "protocol"("id") ON DELETE CASCADE;