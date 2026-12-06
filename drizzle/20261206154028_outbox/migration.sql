CREATE TABLE "event_outbox" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"name" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched_at" timestamp with time zone,
	CONSTRAINT "event_outbox_name" CHECK ("name" ~ '^[^:\s]+:\S+$')
);
--> statement-breakpoint
CREATE TABLE "outbox_delivery" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"event_id" uuid NOT NULL,
	"handler" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone,
	CONSTRAINT "outbox_delivery_event_handler" UNIQUE("event_id","handler"),
	CONSTRAINT "outbox_delivery_state" CHECK ("state" IN ('pending', 'delivered', 'dead')),
	CONSTRAINT "outbox_delivery_delivered_at" CHECK (("state" = 'delivered') = ("delivered_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX "event_outbox_pending_idx" ON "event_outbox" ("id") WHERE "dispatched_at" IS NULL;--> statement-breakpoint
CREATE INDEX "event_outbox_dispatched_at_idx" ON "event_outbox" ("dispatched_at");--> statement-breakpoint
CREATE INDEX "outbox_delivery_state_idx" ON "outbox_delivery" ("state");--> statement-breakpoint
ALTER TABLE "outbox_delivery" ADD CONSTRAINT "outbox_delivery_event_id_event_outbox_id_fkey" FOREIGN KEY ("event_id") REFERENCES "event_outbox"("id") ON DELETE CASCADE;