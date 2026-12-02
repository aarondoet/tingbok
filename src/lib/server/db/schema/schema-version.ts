import { sql } from "drizzle-orm";
import { boolean, check, integer, pgTable } from "drizzle-orm/pg-core";

/**
 * The schema's compatibility record: one row. `compatible_from` is the lowest schema version (the
 * number of core migrations) that code may have been built with and still run against this
 * database. Expand migrations leave it alone; a contract migration (drop, rename, tighten) raises
 * it in its own SQL, so it commits with the change. The schema version itself is the number of
 * applied migrations (#lib/server/db/schema-status.ts).
 */
// raw-sql: a check constraint keeps the table to one row; Drizzle expresses checks as SQL.
export const schemaVersion = pgTable(
	"schema_version",
	{
		id: boolean("id").primaryKey().default(true),
		compatibleFrom: integer("compatible_from").notNull().default(0),
	},
	(table) => [check("schema_version_one_row", sql`${table.id}`)],
);
