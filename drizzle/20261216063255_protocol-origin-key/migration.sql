ALTER TABLE "protocol" ADD COLUMN "origin_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "protocol_origin_key" ON "protocol" ("origin_key") WHERE "origin_key" IS NOT NULL;