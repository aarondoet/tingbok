ALTER TABLE "plugin_builtin_mail"."mail_delivery" ADD COLUMN "sender" text;--> statement-breakpoint
ALTER TABLE "plugin_builtin_mail"."mail_delivery" ADD COLUMN "cc" jsonb;--> statement-breakpoint
ALTER TABLE "plugin_builtin_mail"."mail_delivery" ADD COLUMN "reply_to" text;