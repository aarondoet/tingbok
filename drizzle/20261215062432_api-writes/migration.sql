ALTER TABLE "document_attribution" ADD COLUMN "api_key_id" uuid;--> statement-breakpoint
ALTER TABLE "document_update" ADD COLUMN "api_key_id" uuid;--> statement-breakpoint
ALTER TABLE "document_attribution" ADD CONSTRAINT "document_attribution_api_key_id_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "api_key"("id");--> statement-breakpoint
ALTER TABLE "document_update" ADD CONSTRAINT "document_update_api_key_id_api_key_id_fkey" FOREIGN KEY ("api_key_id") REFERENCES "api_key"("id");--> statement-breakpoint
ALTER TABLE "document_attribution" ADD CONSTRAINT "document_attribution_api_key" CHECK (("actor_kind" = 'api') = ("api_key_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "document_update" ADD CONSTRAINT "document_update_api_key" CHECK (("actor_kind" = 'api') = ("api_key_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "document_update" DROP CONSTRAINT "document_update_actor", ADD CONSTRAINT "document_update_actor" CHECK ("actor_kind" IN ('user', 'system', 'api'));--> statement-breakpoint
ALTER TABLE "document_attribution" DROP CONSTRAINT "document_attribution_actor", ADD CONSTRAINT "document_attribution_actor" CHECK ("actor_kind" IN ('user', 'system', 'api'));