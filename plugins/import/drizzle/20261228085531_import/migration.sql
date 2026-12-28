-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_tingbok_import"."imported_protocol" (
	"key" text PRIMARY KEY,
	"batch_id" uuid NOT NULL,
	"protocol_id" text NOT NULL UNIQUE,
	"state" text NOT NULL,
	CONSTRAINT "imported_protocol_state" CHECK ("state" in ('created', 'written', 'done'))
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_import"."new_number" (
	"batch_id" uuid,
	"source" text,
	"number" text NOT NULL,
	CONSTRAINT "new_number_pkey" PRIMARY KEY("batch_id","source")
);
--> statement-breakpoint
CREATE INDEX "imported_protocol_batch" ON "plugin_tingbok_import"."imported_protocol" ("batch_id");