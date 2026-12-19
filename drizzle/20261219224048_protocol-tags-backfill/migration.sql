-- raw-sql: a data backfill. A NULL watermark makes the scheduled reindex queue the protocol, so every protocol's tags are written in batches; code already treats NULL as "index everything".
UPDATE "protocol" SET "indexed_up_to_id" = NULL WHERE "indexed_up_to_id" IS NOT NULL;
