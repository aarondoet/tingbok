CREATE TABLE "protocol_tag" (
	"protocol_id" uuid,
	"tag" text,
	CONSTRAINT "protocol_tag_pkey" PRIMARY KEY("protocol_id","tag"),
	CONSTRAINT "protocol_tag_tag_not_empty" CHECK (length("tag") > 0)
);
--> statement-breakpoint
CREATE INDEX "protocol_tag_tag" ON "protocol_tag" ("tag");--> statement-breakpoint
ALTER TABLE "protocol_tag" ADD CONSTRAINT "protocol_tag_protocol_id_protocol_id_fkey" FOREIGN KEY ("protocol_id") REFERENCES "protocol"("id") ON DELETE CASCADE;