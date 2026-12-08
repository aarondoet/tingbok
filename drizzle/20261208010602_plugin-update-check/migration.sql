CREATE TABLE "plugin_update_check" (
	"specifier" text PRIMARY KEY,
	"status" text NOT NULL,
	"pinned" text,
	"newest" text,
	"released" date,
	"detail" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plugin_update_check_status" CHECK ("status" in ('current', 'newer', 'not-checked', 'error'))
);
