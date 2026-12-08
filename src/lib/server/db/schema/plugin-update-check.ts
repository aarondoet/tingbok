import { sql } from "drizzle-orm";
import { check, pgTable, text } from "drizzle-orm/pg-core";
import { instantTz, plainDate } from "../types.ts";

/**
 * The result of the daily update check of one pinned plugin (SPEC §8.11), keyed by the specifier as
 * written. `status` is `current`, `newer`, `not-checked` or `error`; `pinned` and `newest` name the
 * pinned version (or commit) and the newest release tag; `released` is the newest release's date. Rows
 * are upserted by every instance that runs the check, so a repeated run only refreshes them.
 */
// raw-sql: a check constraint keeps the status to its four values; Drizzle expresses checks as SQL.
export const pluginUpdateCheck = pgTable(
	"plugin_update_check",
	{
		specifier: text("specifier").primaryKey(),
		status: text("status", {
			enum: ["current", "newer", "not-checked", "error"],
		}).notNull(),
		pinned: text("pinned"),
		newest: text("newest"),
		released: plainDate("released"),
		detail: text("detail"),
		checkedAt: instantTz("checked_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [
		check(
			"plugin_update_check_status",
			sql`${table.status} in ('current', 'newer', 'not-checked', 'error')`,
		),
	],
);
