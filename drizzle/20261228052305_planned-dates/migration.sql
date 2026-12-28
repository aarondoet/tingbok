-- raw-sql: a data backfill. Planned protocols now store the date their text gives; a NULL watermark makes the scheduled reindex queue them.
UPDATE "protocol" SET "indexed_up_to_id" = NULL WHERE "status" = 'planned' AND "indexed_up_to_id" IS NOT NULL;
