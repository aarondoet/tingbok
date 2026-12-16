-- The schema itself is created by the host when it provisions the plugin.
CREATE SEQUENCE "plugin_builtin_todos"."todo_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "plugin_builtin_todos"."todo" (
	"id" text PRIMARY KEY,
	"type_id" text NOT NULL,
	"origin_protocol_id" text NOT NULL,
	"created_on" text NOT NULL,
	"draft" boolean NOT NULL,
	"status" text NOT NULL,
	"start" text,
	"due" text,
	"since" text,
	"assignees" text[] NOT NULL,
	"waiting" text,
	"tags" text[] NOT NULL,
	"body" text NOT NULL,
	"access" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_todos"."todo_appearance" (
	"protocol_id" text,
	"position" integer,
	"todo_id" text NOT NULL,
	"kind" text NOT NULL,
	"agenda_anchor" text,
	"agenda_title" text,
	"access" text NOT NULL,
	CONSTRAINT "todo_appearance_pkey" PRIMARY KEY("protocol_id","position")
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_todos"."todo_issued" (
	"id" text PRIMARY KEY,
	"protocol_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_todos"."todo_occurrence" (
	"protocol_id" text,
	"position" integer,
	"todo_id" text NOT NULL,
	"access" text NOT NULL,
	"status" text,
	"start" text,
	"due" text,
	"since" text,
	"assignees" text[],
	"waiting" text,
	"remind" text,
	"tags" text[],
	"body" text,
	CONSTRAINT "todo_occurrence_pkey" PRIMARY KEY("protocol_id","position")
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_todos"."todo_protocol" (
	"protocol_id" text PRIMARY KEY,
	"type_id" text NOT NULL,
	"starts_at" text NOT NULL,
	"draft" boolean NOT NULL,
	"drafted_at" text
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_todos"."todo_reminder_log" (
	"todo_id" text,
	"anchor" text,
	"kind" text,
	"recipient_key" text,
	"sent_at" text NOT NULL,
	CONSTRAINT "todo_reminder_log_pkey" PRIMARY KEY("todo_id","anchor","kind","recipient_key")
);
--> statement-breakpoint
CREATE INDEX "todo_status" ON "plugin_builtin_todos"."todo" ("status");--> statement-breakpoint
CREATE INDEX "todo_type_id" ON "plugin_builtin_todos"."todo" ("type_id");--> statement-breakpoint
CREATE INDEX "todo_appearance_todo_id" ON "plugin_builtin_todos"."todo_appearance" ("todo_id");--> statement-breakpoint
CREATE INDEX "todo_occurrence_todo_id" ON "plugin_builtin_todos"."todo_occurrence" ("todo_id");