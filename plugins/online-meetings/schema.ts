import { boolean, check, pgSchema, text } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const pluginSchema = pgSchema("plugin_tingbok_online-meetings");

/**
 * The key the names of the rooms and the IDs of the people are derived from: one row, made the first time it is
 * needed. The key is sealed by the host (`ctx.secrets`).
 */
export const roomKey = pluginSchema.table(
	"room_key",
	{
		/** Always true: the primary key allows a single row. */
		single: boolean("single").primaryKey().default(true),
		sealed: text("sealed").notNull(),
	},
	(table) => [
		check("room_key_single", sql`${table.single}`), // raw-sql: Drizzle has no builder for the expression of a check constraint.
	],
);
