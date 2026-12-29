CREATE TABLE "plugin_tingbok_signatures"."attempt" (
	"id" text PRIMARY KEY,
	"request_id" text NOT NULL,
	"role_id" text NOT NULL,
	"person_id" text NOT NULL,
	"name" text NOT NULL,
	"certificate" text NOT NULL,
	"at" text NOT NULL,
	CONSTRAINT "attempt_person" UNIQUE("request_id","person_id")
);
--> statement-breakpoint
ALTER TABLE "plugin_tingbok_signatures"."request" ADD COLUMN "copy_id" text;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_signatures"."attempt" ADD CONSTRAINT "attempt_request_id_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "plugin_tingbok_signatures"."request"("id") ON DELETE CASCADE;