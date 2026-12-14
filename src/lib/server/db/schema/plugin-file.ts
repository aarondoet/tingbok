import { sql } from "drizzle-orm";
import { check, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { storedFile } from "./stored-file.ts";

/*
 * A file a plugin stores under its own key (`ctx.storage`). The key is the plugin's name for the
 * file, scoped to the plugin; the bytes live in a `stored_file` row (ADR 0026) that this row names.
 * Replacing a key marks the old row `deleting`, and deleting the key does the same, in one
 * transaction with this row.
 */
// raw-sql: check constraints express the plugin id and key formats, which Drizzle has no helper for.
export const pluginFile = pgTable(
	"plugin_file",
	{
		/** The plugin's id, `<namespace>:<name>`. */
		pluginId: text("plugin_id").notNull(),
		/** The plugin's key for the file: printable, without control characters, at most 512 characters. */
		key: text("key").notNull(),
		fileId: uuid("file_id")
			.notNull()
			.unique()
			.references(() => storedFile.id),
	},
	(table) => [
		primaryKey({ columns: [table.pluginId, table.key] }),
		check(
			"plugin_file_plugin_id",
			sql`${table.pluginId} ~ '^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$'`,
		),
		check(
			"plugin_file_key",
			sql`length(${table.key}) BETWEEN 1 AND 512 AND ${table.key} !~ '[[:cntrl:]]'`,
		),
	],
);
