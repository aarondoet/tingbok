-- The notes of the dataset fixture. The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_example_notes"."notes" (
	"id" text PRIMARY KEY,
	"author" text,
	"protocol" text NOT NULL,
	"written_at" text NOT NULL,
	"title" text NOT NULL
);
