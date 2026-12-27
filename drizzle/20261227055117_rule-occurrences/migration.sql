CREATE TABLE "rule_occurrence" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"rule" text NOT NULL,
	"protocol_id" uuid NOT NULL,
	"trigger" text NOT NULL,
	"key" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"fired_at" timestamp with time zone,
	"result" jsonb,
	CONSTRAINT "rule_occurrence_rule" CHECK (length("rule") BETWEEN 1 AND 200),
	CONSTRAINT "rule_occurrence_key" CHECK (length("key") BETWEEN 1 AND 200),
	CONSTRAINT "rule_occurrence_result" CHECK (("fired_at" IS NULL) = ("result" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "rule_occurrence_protocol_rule_key" ON "rule_occurrence" ("protocol_id","rule","key");--> statement-breakpoint
ALTER TABLE "rule_occurrence" ADD CONSTRAINT "rule_occurrence_protocol_id_protocol_id_fkey" FOREIGN KEY ("protocol_id") REFERENCES "protocol"("id") ON DELETE CASCADE;