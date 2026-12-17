-- The schema itself is created by the host when it provisions the plugin.
CREATE SEQUENCE "plugin_builtin_motions"."motion_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "plugin_builtin_motions"."motion" (
	"id" text PRIMARY KEY,
	"type_id" text NOT NULL,
	"origin_protocol_id" text NOT NULL,
	"created_on" text NOT NULL,
	"draft" boolean NOT NULL,
	"status" text,
	"votes" jsonb,
	"category" text,
	"effective_category" text,
	"category_type_id" text NOT NULL,
	"proposers" text[] NOT NULL,
	"tags" text[] NOT NULL,
	"body" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_motions"."motion_appearance" (
	"protocol_id" text,
	"position" integer,
	"motion_id" text NOT NULL,
	"kind" text NOT NULL,
	"agenda_anchor" text,
	"agenda_title" text,
	"access" text NOT NULL,
	CONSTRAINT "motion_appearance_pkey" PRIMARY KEY("protocol_id","position")
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_motions"."motion_issued" (
	"id" text PRIMARY KEY,
	"protocol_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_motions"."motion_occurrence" (
	"protocol_id" text,
	"position" integer,
	"motion_id" text NOT NULL,
	"access" text NOT NULL,
	"status" text,
	"votes" jsonb,
	"category" text,
	"proposers" text[],
	"tags" text[],
	"body" text,
	CONSTRAINT "motion_occurrence_pkey" PRIMARY KEY("protocol_id","position")
);
--> statement-breakpoint
CREATE TABLE "plugin_builtin_motions"."motion_protocol" (
	"protocol_id" text PRIMARY KEY,
	"type_id" text NOT NULL,
	"starts_at" text NOT NULL,
	"draft" boolean NOT NULL
);
--> statement-breakpoint
CREATE INDEX "motion_status" ON "plugin_builtin_motions"."motion" ("status");--> statement-breakpoint
CREATE INDEX "motion_type_id" ON "plugin_builtin_motions"."motion" ("type_id");--> statement-breakpoint
CREATE INDEX "motion_appearance_motion_id" ON "plugin_builtin_motions"."motion_appearance" ("motion_id");--> statement-breakpoint
CREATE INDEX "motion_occurrence_motion_id" ON "plugin_builtin_motions"."motion_occurrence" ("motion_id");