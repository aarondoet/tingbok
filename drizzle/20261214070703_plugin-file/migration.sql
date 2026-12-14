CREATE TABLE "plugin_file" (
	"plugin_id" text,
	"key" text,
	"file_id" uuid NOT NULL UNIQUE,
	CONSTRAINT "plugin_file_pkey" PRIMARY KEY("plugin_id","key"),
	CONSTRAINT "plugin_file_plugin_id" CHECK ("plugin_id" ~ '^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$'),
	CONSTRAINT "plugin_file_key" CHECK (length("key") BETWEEN 1 AND 512 AND "key" !~ '[[:cntrl:]]')
);
--> statement-breakpoint
ALTER TABLE "plugin_file" ADD CONSTRAINT "plugin_file_file_id_stored_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_file"("id");