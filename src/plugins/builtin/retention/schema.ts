import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	jsonb,
	pgSchema,
	primaryKey,
	text,
	uniqueIndex,
} from "drizzle-orm/pg-core";
import { instantTz } from "./columns.ts";
import type { PolicyStatus, RunCounts } from "./types.ts";

/*
 * The tables of `builtin:retention`, in the plugin's own schema (ADR 0074).
 *
 * `policy` holds the rules: an age per dataset, optionally for one meeting type and one protocol status.
 * `mark` holds the records that a run found due (`marked`) and the ones an administrator keeps (`exempt`).
 * `hold` holds the protocols under a legal hold, one row for the administrators and one per plugin. `run` is the run log; at most one run is unfinished, and the
 * instance that works on it holds a lease, which another instance may take over once it has ended.
 */

/** The plugin's schema (`plugin_<ns>_<name>`, see `pluginSchemaName` in the SDK). */
export const retentionSchema = pgSchema("plugin_builtin_retention");

export const policy = retentionSchema.table(
	"policy",
	{
		/** The dataset's key, `<plugin>/<name>` or `core/<name>`. */
		dataset: text("dataset").notNull(),
		/** A meeting type's id, or empty for every type without a rule of its own. */
		typeId: text("type_id").notNull().default(""),
		/** A protocol status, or empty for a dataset without statuses. */
		status: text("status").$type<PolicyStatus | "">().notNull().default(""),
		/** Null keeps the records. */
		days: integer("days"),
	},
	(table) => [
		primaryKey({ columns: [table.dataset, table.typeId, table.status] }),
		check("policy_days", sql`${table.days} > 0`), // raw-sql: a check constraint on the age, which Drizzle has no helper for.
	],
);

export const mark = retentionSchema.table(
	"mark",
	{
		dataset: text("dataset").notNull(),
		recordId: text("record_id").notNull(),
		state: text("state").$type<"marked" | "exempt">().notNull(),
		/** When the record was found due, or exempted: the grace period counts from here. */
		at: instantTz("at").notNull(),
		/** The run that last found the record due; a mark the current run did not see is released. */
		seenBy: text("seen_by"),
	},
	(table) => [
		primaryKey({ columns: [table.dataset, table.recordId] }),
		check("mark_state", sql`${table.state} IN ('marked', 'exempt')`), // raw-sql: a check constraint names the states, which Drizzle has no helper for.
	],
);

export const hold = retentionSchema.table(
	"hold",
	{
		protocolId: text("protocol_id").notNull(),
		/** The plugin whose hold it is; empty for one of an administrator. */
		pluginId: text("plugin_id").notNull().default(""),
		reason: text("reason").notNull(),
		/** The user who set it. */
		createdBy: text("created_by"),
		createdAt: instantTz("created_at").notNull(),
	},
	(table) => [primaryKey({ columns: [table.protocolId, table.pluginId] })],
);

export const run = retentionSchema.table(
	"run",
	{
		id: text("id").primaryKey(),
		state: text("state").$type<"running" | "done" | "failed">().notNull(),
		/** The administrator who asked for it; null for the daily run. */
		requestedBy: text("requested_by"),
		startedAt: instantTz("started_at").notNull(),
		finishedAt: instantTz("finished_at"),
		/** Who works on it, and until when nobody else may; null while it waits for its next job. */
		leaseBy: text("lease_by"),
		leaseUntil: instantTz("lease_until"),
		/** The datasets that are finished. */
		finished: jsonb("finished").$type<string[]>().notNull(),
		/** The position in the dataset it works on; null before its first page. */
		cursor: text("cursor"),
		counts: jsonb("counts").$type<RunCounts>().notNull(),
	},
	(table) => [
		uniqueIndex("run_unfinished")
			.on(table.state)
			.where(sql`${table.state} = 'running'`), // raw-sql: a partial index allows one unfinished run.
		index("run_started_idx").on(table.startedAt),
		check("run_state", sql`${table.state} IN ('running', 'done', 'failed')`), // raw-sql: a check constraint names the states, which Drizzle has no helper for.
	],
);
