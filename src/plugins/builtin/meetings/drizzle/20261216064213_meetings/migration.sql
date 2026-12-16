-- The schema itself is created by the host when it provisions the plugin.
CREATE SEQUENCE "plugin_builtin_meetings"."meeting_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "plugin_builtin_meetings"."meeting" (
	"id" text PRIMARY KEY,
	"source_protocol_id" text NOT NULL,
	"type_id" text NOT NULL,
	"planned_protocol_id" text,
	"date" text NOT NULL,
	"title" text,
	"location" text
);
