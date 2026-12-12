-- The schema itself is created by the host when it provisions the plugin.
CREATE SEQUENCE "plugin_builtin_people"."person_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "plugin_builtin_people"."handle_claim" (
	"handle" text PRIMARY KEY,
	"owner_kind" text NOT NULL,
	"owner_id" text NOT NULL,
	CONSTRAINT "handle_claim_form" CHECK ("handle" ~ '^[a-z0-9](?:[a-z0-9._-]{0,30}[a-z0-9])?$')
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_people"."people_group" (
	"id" text PRIMARY KEY DEFAULT uuidv7(),
	"handle" text NOT NULL,
	"display_name" text NOT NULL,
	"description" text,
	"reminders" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_people"."people_group_member" (
	"group_id" text,
	"person_id" text,
	"role" text,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "people_group_member_pkey" PRIMARY KEY("group_id","person_id")
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_people"."person" (
	"id" text PRIMARY KEY DEFAULT 'P-' || nextval('person_seq'),
	"handle" text,
	"display_name" text NOT NULL,
	"kind" text NOT NULL,
	"user_id" text,
	"email" text,
	"locale" text,
	"note" text,
	"reminders" boolean DEFAULT true NOT NULL,
	"detached" text[] DEFAULT '{}'::text[] NOT NULL,
	"merged_into" text,
	"archived_at" timestamp with time zone,
	"forgotten_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "person_kind" CHECK ("kind" IN ('member', 'guest', 'contact')),
	CONSTRAINT "person_member_has_user" CHECK ("kind" <> 'member' OR "user_id" IS NOT NULL),
	CONSTRAINT "person_not_merged_into_itself" CHECK ("merged_into" IS DISTINCT FROM "id")
);
--> statement-breakpoint
CREATE INDEX "people_group_member_person" ON "plugin_builtin_people"."people_group_member" ("person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "person_user_id" ON "plugin_builtin_people"."person" ("user_id");--> statement-breakpoint
CREATE INDEX "person_merged_into" ON "plugin_builtin_people"."person" ("merged_into");--> statement-breakpoint
ALTER TABLE "plugin_builtin_people"."people_group_member" ADD CONSTRAINT "people_group_member_group_id_people_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "plugin_builtin_people"."people_group"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_builtin_people"."people_group_member" ADD CONSTRAINT "people_group_member_person_id_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "plugin_builtin_people"."person"("id");