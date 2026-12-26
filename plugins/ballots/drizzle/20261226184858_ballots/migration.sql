-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_tingbok_ballots"."ballot" (
	"id" uuid PRIMARY KEY,
	"protocol_id" text,
	"motion_id" text,
	"subject_ref" text,
	"question" text NOT NULL,
	"mode" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"weighted" boolean DEFAULT false NOT NULL,
	"vote_time" text,
	"opened_at" timestamp with time zone NOT NULL,
	"opened_by" text,
	"closes_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"heads" integer NOT NULL,
	"weight" bigint NOT NULL,
	"for" integer DEFAULT 0 NOT NULL,
	"against" integer DEFAULT 0 NOT NULL,
	"abstain" integer DEFAULT 0 NOT NULL,
	"weighted_votes" text,
	"public_key" text,
	"sealed_key" text,
	"written" text,
	CONSTRAINT "ballot_subject" CHECK (("subject_ref" IS NULL) = ("protocol_id" IS NOT NULL AND "motion_id" IS NOT NULL)),
	CONSTRAINT "ballot_mode" CHECK ("mode" IN ('counts', 'roll-call', 'named', 'secret')),
	CONSTRAINT "ballot_state" CHECK ("state" IN ('open', 'closed', 'cancelled')),
	CONSTRAINT "ballot_key" CHECK (("sealed_key" IS NOT NULL) = ("mode" = 'secret' AND "state" = 'open'))
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_ballots"."named_vote" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL UNIQUE,
	"ballot_id" uuid,
	"person_id" text,
	"option" text NOT NULL,
	"by_editor" boolean NOT NULL,
	CONSTRAINT "named_vote_pkey" PRIMARY KEY("ballot_id","person_id"),
	CONSTRAINT "named_vote_option" CHECK ("option" IN ('for', 'against', 'abstain'))
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_ballots"."spent_token" (
	"ballot_id" uuid,
	"token" text,
	CONSTRAINT "spent_token_pkey" PRIMARY KEY("ballot_id","token")
);
--> statement-breakpoint
CREATE TABLE "plugin_tingbok_ballots"."voter" (
	"ballot_id" uuid,
	"person_id" text,
	"heads" integer NOT NULL,
	"weight" bigint NOT NULL,
	"represented" text[] NOT NULL,
	"issued" text,
	CONSTRAINT "voter_pkey" PRIMARY KEY("ballot_id","person_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "ballot_open_motion" ON "plugin_tingbok_ballots"."ballot" ("protocol_id","motion_id") WHERE "state" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "ballot_open_subject" ON "plugin_tingbok_ballots"."ballot" ("subject_ref") WHERE "state" = 'open';--> statement-breakpoint
CREATE INDEX "ballot_protocol" ON "plugin_tingbok_ballots"."ballot" ("protocol_id");--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ballots"."named_vote" ADD CONSTRAINT "named_vote_ballot_id_person_id_voter_ballot_id_person_id_fkey" FOREIGN KEY ("ballot_id","person_id") REFERENCES "plugin_tingbok_ballots"."voter"("ballot_id","person_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ballots"."spent_token" ADD CONSTRAINT "spent_token_ballot_id_ballot_id_fkey" FOREIGN KEY ("ballot_id") REFERENCES "plugin_tingbok_ballots"."ballot"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "plugin_tingbok_ballots"."voter" ADD CONSTRAINT "voter_ballot_id_ballot_id_fkey" FOREIGN KEY ("ballot_id") REFERENCES "plugin_tingbok_ballots"."ballot"("id") ON DELETE CASCADE;