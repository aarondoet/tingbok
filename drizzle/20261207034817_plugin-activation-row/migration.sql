-- raw-sql: the activation epoch has exactly one row, created with the table; later changes lock it.
INSERT INTO "plugin_activation" ("id", "epoch") VALUES (true, 0) ON CONFLICT DO NOTHING;
