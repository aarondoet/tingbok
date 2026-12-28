/*
 * What the plugin remembers of an import. A protocol goes through three steps, and each may be the last one before a
 * page is closed or a connection breaks: the next try goes on from there.
 */
import { sql } from "drizzle-orm";
import {
	check,
	index,
	pgSchema,
	primaryKey,
	text,
	uuid,
} from "drizzle-orm/pg-core";

export const pluginSchema = pgSchema("plugin_tingbok_import");

/** `created`: it is there without its text. `written`: attachments may be missing. `done`: never touched again. */
export type ImportState = "created" | "written" | "done";

export const importedProtocol = pluginSchema.table(
	"imported_protocol",
	{
		/** Names the protocol in the files: its id where it comes from, or the digest of a file. */
		key: text("key").primaryKey(),
		/** What is imported together shares its numbers. */
		batchId: uuid("batch_id").notNull(),
		protocolId: text("protocol_id").notNull().unique(),
		state: text("state").$type<ImportState>().notNull(),
	},
	(table) => [
		index("imported_protocol_batch").on(table.batchId),
		check(
			"imported_protocol_state",
			// raw-sql: a check constraint has no builder
			sql`${table.state} in ('created', 'written', 'done')`,
		),
	],
);

/** The number an item or a person of the files has here (`M-12` there is `M-40` here). */
export const newNumber = pluginSchema.table(
	"new_number",
	{
		batchId: uuid("batch_id").notNull(),
		source: text("source").notNull(),
		number: text("number").notNull(),
	},
	(table) => [primaryKey({ columns: [table.batchId, table.source] })],
);
