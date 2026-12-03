CREATE TABLE "group" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"name" text NOT NULL UNIQUE,
	"source" text DEFAULT 'sso' NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_source" CHECK ("source" = 'sso')
);
--> statement-breakpoint
CREATE TABLE "user_group" (
	"user_id" uuid,
	"group_id" uuid,
	CONSTRAINT "user_group_pkey" PRIMARY KEY("user_id","group_id")
);
--> statement-breakpoint
CREATE TABLE "user_group_sync" (
	"user_id" uuid PRIMARY KEY,
	"refreshed_at" timestamp with time zone,
	"refreshing_until" timestamp with time zone,
	"retry_after" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "username" text;--> statement-breakpoint
CREATE INDEX "user_group_group_id_idx" ON "user_group" ("group_id");--> statement-breakpoint
ALTER TABLE "user_group" ADD CONSTRAINT "user_group_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "user_group" ADD CONSTRAINT "user_group_group_id_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "group"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "user_group_sync" ADD CONSTRAINT "user_group_sync_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;