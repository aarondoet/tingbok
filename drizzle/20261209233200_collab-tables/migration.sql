CREATE TABLE "document_state" (
	"protocol_id" uuid PRIMARY KEY,
	"up_to_id" bigint NOT NULL,
	"state" bytea NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_update" (
	"id" bigserial PRIMARY KEY,
	"protocol_id" uuid NOT NULL,
	"update" bytea NOT NULL,
	"user_id" uuid,
	"actor_kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_update_actor" CHECK ("actor_kind" IN ('user', 'system'))
);
--> statement-breakpoint
CREATE TABLE "document_version" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"protocol_id" uuid NOT NULL,
	"up_to_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"label" text,
	"markdown" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_version_kind" CHECK ("kind" IN ('auto', 'named', 'publish'))
);
--> statement-breakpoint
ALTER TABLE "protocol" ALTER COLUMN "compiled_up_to_id" SET DATA TYPE text USING "compiled_up_to_id"::text;--> statement-breakpoint
CREATE INDEX "document_update_protocol_idx" ON "document_update" ("protocol_id","id");--> statement-breakpoint
CREATE INDEX "document_version_protocol_idx" ON "document_version" ("protocol_id","created_at");--> statement-breakpoint
ALTER TABLE "document_state" ADD CONSTRAINT "document_state_protocol_id_protocol_id_fkey" FOREIGN KEY ("protocol_id") REFERENCES "protocol"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "document_update" ADD CONSTRAINT "document_update_protocol_id_protocol_id_fkey" FOREIGN KEY ("protocol_id") REFERENCES "protocol"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "document_update" ADD CONSTRAINT "document_update_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_protocol_id_protocol_id_fkey" FOREIGN KEY ("protocol_id") REFERENCES "protocol"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;