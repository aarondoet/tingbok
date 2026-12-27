import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	jsonb,
	pgSchema,
	text,
} from "drizzle-orm/pg-core";

/*
 * The tables of `builtin:printer`, in the plugin's own schema.
 *
 * `print_job` is the printer's outbox and its history: a row is written in the transaction that queues a
 * job, and its state only moves forward (`queued` → `submitting` → `submitted` → a final state; the
 * `submitting` → `queued` step is a retry before anything reached the printer). The row keeps the printer
 * and the options as they were when the job was queued, so a later settings change does not change the
 * job. The PDF is a plugin file (`ctx.storage`); `file_key` names it until the job is final.
 */

/** The plugin's schema (`plugin_<ns>_<name>`, see `pluginSchemaName` in the SDK). */
export const printerSchema = pgSchema("plugin_builtin_printer");

/** The states of a print job (see the table's comment). */
export const PRINT_JOB_STATES = [
	"queued",
	"submitting",
	"submitted",
	"completed",
	"aborted",
	"canceled",
	"failed",
	"unknown",
] as const;

export type PrintJobState = (typeof PRINT_JOB_STATES)[number];

/** The states a job does not leave. */
export const FINAL_STATES: readonly PrintJobState[] = [
	"completed",
	"aborted",
	"canceled",
	"failed",
	"unknown",
];

export const printJob = printerSchema.table(
	"print_job",
	{
		id: text("id").primaryKey(),
		/** The protocol printed; absent for the test page. */
		protocolId: text("protocol_id"),
		/** The block printed, when only a block is. */
		blockRef: text("block_ref"),
		/** `public` or `internal` for a protocol; absent for a block of a draft and the test page. */
		version: text("version"),
		printerId: text("printer_id").notNull(),
		/** What the printer is connected through (`<pluginId>/<id>`); absent for IPP. */
		transport: text("transport"),
		/** The address (the IPP URI) and the name as they were when the job was queued. */
		printerUri: text("printer_uri").notNull(),
		printerName: text("printer_name").notNull(),
		/** The user who asked; absent for jobs the system queued. */
		requestedBy: text("requested_by"),
		jobName: text("job_name").notNull(),
		/** The resolved options (`PrintOptions`) as JSON. */
		options: jsonb("options").notNull(),
		/** The plugin file that holds the PDF while the job is not final. */
		fileKey: text("file_key"),
		state: text("state").notNull().default("queued"),
		/** The job id an IPP printer assigned. */
		printerJobId: integer("printer_job_id"),
		/** What a plugin's transport named the job. */
		handle: text("handle"),
		/** How many times the job was sent (a retry before sending counts too). */
		attempts: integer("attempts").notNull().default(0),
		lastError: text("last_error"),
		/** ISO instants (UTC, milliseconds), ordered as text. */
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(table) => [
		index("print_job_requested_by_idx").on(table.requestedBy, table.createdAt),
		index("print_job_state_idx").on(table.state),
		check(
			"print_job_state",
			// raw-sql: a check constraint names the state machine's values, which Drizzle has no helper for.
			sql`${table.state} IN ('queued', 'submitting', 'submitted', 'completed', 'aborted', 'canceled', 'failed', 'unknown')`,
		),
	],
);
