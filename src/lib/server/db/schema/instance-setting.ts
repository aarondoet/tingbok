import { sql } from "drizzle-orm";
import { integer, jsonb, pgTable, text } from "drizzle-orm/pg-core";
import { instantTz } from "../types.ts";

/**
 * Instance-wide settings, one row per key (for example `seo`). The value is validated with the
 * key's Valibot schema on every read and write (#lib/server/db/instance-settings.ts). `version`
 * grows by one on every write, for compare-and-set updates.
 */
// raw-sql: `now()` as the default of updated_at (the custom column type has no defaultNow()).
export const instanceSetting = pgTable("instance_setting", {
	key: text("key").primaryKey(),
	value: jsonb("value").notNull(),
	version: integer("version").notNull().default(1),
	updatedAt: instantTz("updated_at")
		.notNull()
		.default(sql`now()`),
});
