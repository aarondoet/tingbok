CREATE TABLE "plugin_builtin_search"."attachment_text" (
	"attachment_id" text PRIMARY KEY,
	"protocol_id" text NOT NULL,
	"extractor" text NOT NULL,
	"version" text NOT NULL,
	"text" text NOT NULL,
	"failed" boolean NOT NULL
);
--> statement-breakpoint
CREATE INDEX "attachment_text_protocol" ON "plugin_builtin_search"."attachment_text" ("protocol_id");