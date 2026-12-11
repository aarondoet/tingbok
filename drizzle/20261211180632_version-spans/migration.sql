ALTER TABLE "document_version" ADD COLUMN "spans" jsonb;--> statement-breakpoint
ALTER TABLE "document_version" ADD COLUMN "restored_from_id" uuid;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_restored_from_id_document_version_id_fkey" FOREIGN KEY ("restored_from_id") REFERENCES "document_version"("id") ON DELETE SET NULL;