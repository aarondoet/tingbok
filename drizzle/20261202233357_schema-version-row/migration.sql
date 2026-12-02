-- raw-sql: hand-written: the compatibility record's single row. Contract migrations raise
-- compatible_from with an UPDATE of this row (see the add-migration skill).
INSERT INTO "schema_version" DEFAULT VALUES;
