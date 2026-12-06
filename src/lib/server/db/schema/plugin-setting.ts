import { sql } from "drizzle-orm";
import { check, jsonb, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { instantTz } from "../types.ts";

/**
 * A plugin's settings in the `global` and `user` scopes (SPEC §5.1, §8.7; ADR 0037). One row per
 * plugin, scope and scope id: the global scope has the empty id, a user's scope the user's id.
 * `value` holds the stored values with secret fields encrypted, or null while nothing is stored.
 * Meeting-type settings live in `meeting_type.plugin_config`.
 */
// raw-sql: check constraints, which Drizzle expresses as SQL: the scope and its id, and the plugin id's shape.
export const pluginSetting = pgTable(
	"plugin_setting",
	{
		pluginId: text("plugin_id").notNull(),
		scope: text("scope", { enum: ["global", "user"] }).notNull(),
		scopeId: text("scope_id").notNull().default(""),
		value: jsonb("value"),
		updatedAt: instantTz("updated_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [
		primaryKey({ columns: [table.pluginId, table.scope, table.scopeId] }),
		check(
			"plugin_setting_scope",
			sql`(${table.scope} = 'global' AND ${table.scopeId} = '') OR (${table.scope} = 'user' AND ${table.scopeId} <> '')`,
		),
		check(
			"plugin_setting_plugin_id",
			sql`${table.pluginId} ~ '^[a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9-]*$'`,
		),
	],
);
