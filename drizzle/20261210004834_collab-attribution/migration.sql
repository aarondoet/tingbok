CREATE TABLE "document_attribution" (
	"protocol_id" uuid,
	"update_id" bigint,
	"user_id" uuid,
	"actor_kind" text NOT NULL,
	"inserts" bytea NOT NULL,
	"deletes" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_attribution_pkey" PRIMARY KEY("protocol_id","update_id"),
	CONSTRAINT "document_attribution_actor" CHECK ("actor_kind" IN ('user', 'system'))
);
--> statement-breakpoint
ALTER TABLE "document_attribution" ADD CONSTRAINT "document_attribution_protocol_id_protocol_id_fkey" FOREIGN KEY ("protocol_id") REFERENCES "protocol"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "document_attribution" ADD CONSTRAINT "document_attribution_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE SET NULL;