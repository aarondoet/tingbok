ALTER TABLE "plugin_builtin_retention"."hold" ADD COLUMN "plugin_id" text DEFAULT '';--> statement-breakpoint
ALTER TABLE "plugin_builtin_retention"."hold" DROP CONSTRAINT "hold_pkey";--> statement-breakpoint
ALTER TABLE "plugin_builtin_retention"."hold" ADD PRIMARY KEY ("protocol_id","plugin_id");