ALTER TABLE "plugin_tingbok_ballots"."named_vote" DROP CONSTRAINT "named_vote_option";--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ballots"."ballot" ADD COLUMN "subject_plugin" text;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ballots"."ballot" ADD COLUMN "options" jsonb;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ballots"."ballot" ADD COLUMN "option_counts" jsonb;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ballots"."ballot" ADD COLUMN "option_weights" jsonb;--> statement-breakpoint
DROP INDEX "plugin_tingbok_ballots"."ballot_open_subject";--> statement-breakpoint
CREATE UNIQUE INDEX "ballot_open_subject" ON "plugin_tingbok_ballots"."ballot" ("subject_plugin","subject_ref") WHERE "state" = 'open';--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ballots"."ballot" ADD CONSTRAINT "ballot_options" CHECK (("options" IS NULL) = ("option_counts" IS NULL) AND ("options" IS NULL OR "subject_ref" IS NOT NULL));