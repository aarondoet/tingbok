import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	pgSequence,
	pgTable,
	text,
} from "drizzle-orm/pg-core";
import { instantTz } from "../types.ts";

/**
 * The sequence that orders the enablement of plugins: every enable takes the next value, so the
 * plugin enabled last has the highest `enable_seq` and comes first in translation priority (SPEC §3.7).
 */
export const pluginEnableSeq = pgSequence("plugin_enable_seq");

/**
 * Whether a plugin is enabled (SPEC §8.2, P3-9). One row per plugin the admin has ever enabled:
 * a disabled plugin keeps its row, its last `enable_seq` and its data. `installed_version` is the
 * version that was enabled last. A plugin without a row has never been enabled.
 */
// raw-sql: check constraints, which Drizzle expresses as SQL: the plugin id's shape and that an enabled plugin has its enable sequence value.
export const pluginState = pgTable(
	"plugin_state",
	{
		pluginId: text("plugin_id").primaryKey(),
		enabled: boolean("enabled").notNull(),
		installedVersion: text("installed_version").notNull(),
		enableSeq: bigint("enable_seq", { mode: "number" }).notNull(),
		updatedAt: instantTz("updated_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [
		check(
			"plugin_state_plugin_id",
			sql`${table.pluginId} ~ '^[a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9-]*$'`,
		),
		check("plugin_state_enable_seq", sql`${table.enableSeq} > 0`),
	],
);

/**
 * The activation epoch: one row, counting every change of the plugin enablement. Every change
 * (enable, disable, purge) increments it in its transaction, which also takes the row's lock, so
 * concurrent admin changes run one after another. The client and the caches compare epochs.
 */
// raw-sql: a check constraint keeps the table to one row; Drizzle expresses checks as SQL.
export const pluginActivation = pgTable(
	"plugin_activation",
	{
		id: boolean("id").primaryKey().default(true),
		epoch: bigint("epoch", { mode: "number" }).notNull().default(0),
	},
	(table) => [check("plugin_activation_one_row", sql`${table.id}`)],
);
