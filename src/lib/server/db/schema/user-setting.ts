import { sql } from "drizzle-orm";
import { check, integer, jsonb, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { instantTz } from "../types.ts";
import { user } from "./auth.ts";

/**
 * A core per-user setting (SPEC 7.1, 10.1): one row per user and key, for example `protocol.layout`.
 * The value is checked with the key's Valibot schema on every read and write
 * (#lib/server/user-settings.ts); `version` grows by one on every write, for compare-and-set updates.
 * A user's rows go with the user.
 */
// raw-sql: check constraint, which Drizzle expresses as SQL: the key's shape.
export const userSetting = pgTable(
	"user_setting",
	{
		userId: uuid("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		key: text("key").notNull(),
		value: jsonb("value").notNull(),
		version: integer("version").notNull().default(1),
		updatedAt: instantTz("updated_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.key] }),
		check(
			"user_setting_key",
			sql`${table.key} ~ '^[a-z][a-z0-9.-]*$'`,
		),
	],
);
