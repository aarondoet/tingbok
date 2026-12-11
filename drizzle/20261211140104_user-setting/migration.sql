CREATE TABLE "user_setting" (
	"user_id" uuid,
	"key" text,
	"value" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_setting_pkey" PRIMARY KEY("user_id","key"),
	CONSTRAINT "user_setting_key" CHECK ("key" ~ '^[a-z][a-z0-9.-]*$')
);
--> statement-breakpoint
ALTER TABLE "user_setting" ADD CONSTRAINT "user_setting_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;