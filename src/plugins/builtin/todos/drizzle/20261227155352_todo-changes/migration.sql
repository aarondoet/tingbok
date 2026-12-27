CREATE TABLE "plugin_builtin_todos"."todo_change" (
	"id" text PRIMARY KEY,
	"todo_id" text NOT NULL,
	"at" text NOT NULL,
	"values" jsonb NOT NULL,
	"protocol_id" text NOT NULL,
	"access" text NOT NULL,
	"user_id" text,
	"plugin_id" text
);
--> statement-breakpoint
ALTER TABLE "plugin_builtin_todos"."todo_occurrence" ADD COLUMN "written" jsonb;--> statement-breakpoint
CREATE INDEX "todo_change_todo_id" ON "plugin_builtin_todos"."todo_change" ("todo_id");--> statement-breakpoint
CREATE INDEX "todo_change_user_id" ON "plugin_builtin_todos"."todo_change" ("user_id");