CREATE TABLE "stored_file" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"storage_key" text NOT NULL UNIQUE,
	"state" text DEFAULT 'pending' NOT NULL,
	"size" bigint,
	"sha256" text,
	"mime" text NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delete_after" timestamp with time zone NOT NULL,
	CONSTRAINT "stored_file_state" CHECK ("state" IN ('pending', 'committed', 'deleting')),
	CONSTRAINT "stored_file_committed_has_bytes" CHECK ("state" <> 'committed' OR ("size" IS NOT NULL AND "sha256" IS NOT NULL)),
	CONSTRAINT "stored_file_sha256" CHECK ("sha256" IS NULL OR "sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "stored_file_size" CHECK ("size" IS NULL OR "size" >= 0),
	CONSTRAINT "stored_file_kind" CHECK ("kind" ~ '^[a-z][a-z0-9-]*$'),
	CONSTRAINT "stored_file_storage_key" CHECK ("storage_key" ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' AND length("storage_key") <= 512)
);
--> statement-breakpoint
CREATE INDEX "stored_file_state_idx" ON "stored_file" ("state","delete_after");