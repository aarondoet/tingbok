ALTER TABLE "plugin_builtin_calendar"."account" DROP COLUMN "server_url";--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."account" DROP COLUMN "username";--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."account" DROP COLUMN "sealed_password";--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."calendar" DROP COLUMN "ctag";--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."account" ALTER COLUMN "provider" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."account" ALTER COLUMN "values" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "plugin_builtin_calendar"."account" ALTER COLUMN "secrets" SET NOT NULL;