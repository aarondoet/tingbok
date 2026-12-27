CREATE TABLE "plugin_builtin_meetings"."scheduled" (
	"protocol_id" text PRIMARY KEY,
	"type_id" text NOT NULL,
	"date" text NOT NULL,
	"location" text
);
