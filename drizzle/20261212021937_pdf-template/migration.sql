CREATE TABLE "pdf_template" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"name" text NOT NULL UNIQUE,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pdf_template_name" CHECK (length("name") BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE TABLE "pdf_template_asset" (
	"version" integer,
	"name" text,
	"file_id" uuid NOT NULL,
	CONSTRAINT "pdf_template_asset_pkey" PRIMARY KEY("version","name"),
	CONSTRAINT "pdf_template_asset_name" CHECK ("name" ~ '^[a-z][a-z0-9_]{0,39}$')
);
--> statement-breakpoint
CREATE TABLE "pdf_template_version" (
	"version" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "pdf_template_version_version_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 2 CACHE 1),
	"template_id" uuid NOT NULL,
	"html" text NOT NULL,
	"css" text NOT NULL,
	"header" text NOT NULL,
	"footer" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid
);
--> statement-breakpoint
ALTER TABLE "meeting_type" ADD COLUMN "template_id" uuid;--> statement-breakpoint
CREATE INDEX "pdf_template_version_template_idx" ON "pdf_template_version" ("template_id");--> statement-breakpoint
ALTER TABLE "meeting_type" ADD CONSTRAINT "meeting_type_template_id_pdf_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "pdf_template"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "pdf_template_asset" ADD CONSTRAINT "pdf_template_asset_version_pdf_template_version_version_fkey" FOREIGN KEY ("version") REFERENCES "pdf_template_version"("version") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pdf_template_asset" ADD CONSTRAINT "pdf_template_asset_file_id_stored_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_file"("id");--> statement-breakpoint
ALTER TABLE "pdf_template_version" ADD CONSTRAINT "pdf_template_version_template_id_pdf_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "pdf_template"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pdf_template_version" ADD CONSTRAINT "pdf_template_version_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;