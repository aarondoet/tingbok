-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_builtin_search"."search_entry" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "plugin_builtin_search"."search_entry_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"source_key" text NOT NULL,
	"protocol_id" text,
	"language_type_id" text,
	"access" text NOT NULL,
	"kind" text NOT NULL,
	"plugin_id" text NOT NULL,
	"audience_type_ids" text[] NOT NULL,
	"audience_authenticated" boolean NOT NULL,
	"language" regconfig NOT NULL,
	"title" text NOT NULL,
	"headings" text NOT NULL,
	"body" text NOT NULL,
	"url" text NOT NULL,
	"link_permission" text,
	"date" text,
	"facets" jsonb NOT NULL,
	"badges" jsonb NOT NULL,
	"anonymous" boolean NOT NULL,
	"payload_hash" text NOT NULL,
	"sync_run" text NOT NULL,
	"tsv" tsvector GENERATED ALWAYS AS (setweight(to_tsvector("language", coalesce("title", '')), 'A') || setweight(to_tsvector("language", coalesce("headings", '')), 'B') || setweight(to_tsvector("language", coalesce("body", '')), 'C')) STORED
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_search"."search_rebuild" (
	"id" integer PRIMARY KEY,
	"finished_at" text,
	"run_id" text
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_search"."search_source_kind" (
	"id" text PRIMARY KEY,
	"plugin_id" text NOT NULL,
	"label" text NOT NULL,
	"icon" text NOT NULL,
	"facets" jsonb NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "search_entry_source_access" ON "plugin_builtin_search"."search_entry" ("source_key","access");--> statement-breakpoint
CREATE INDEX "search_entry_tsv" ON "plugin_builtin_search"."search_entry" USING gin ("tsv");--> statement-breakpoint
CREATE INDEX "search_entry_audience" ON "plugin_builtin_search"."search_entry" USING gin ("audience_type_ids");--> statement-breakpoint
CREATE INDEX "search_entry_facets" ON "plugin_builtin_search"."search_entry" USING gin ("facets" jsonb_path_ops);--> statement-breakpoint
CREATE INDEX "search_entry_kind_date" ON "plugin_builtin_search"."search_entry" ("kind","date");--> statement-breakpoint
CREATE INDEX "search_entry_protocol" ON "plugin_builtin_search"."search_entry" ("protocol_id");--> statement-breakpoint
CREATE INDEX "search_entry_language_type" ON "plugin_builtin_search"."search_entry" ("language_type_id");