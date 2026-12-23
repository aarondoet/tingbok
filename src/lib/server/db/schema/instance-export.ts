import { sql } from "drizzle-orm";
import {
	check,
	index,
	pgTable,
	text,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { id } from "../columns.ts";
import { instantTz } from "../types.ts";
import { user } from "./auth.ts";
import { storedFile } from "./stored-file.ts";

/** The life of an instance export (ADR 0073). The last three are final. */
export const EXPORT_STATES = [
	"queued",
	"running",
	"ready",
	"downloading",
	"downloaded",
	"expired",
	"failed",
] as const;

/*
 * The exports of all instance data (ADR 0073). At most one is queued or running. A finished one holds its file
 * until it was downloaded once or expires; a download claims the row with `claim_id` and a lease
 * (`claim_until`), so no second download runs beside it.
 */
// raw-sql: check constraints on the state and what each state holds, and a partial unique index over a constant, which Drizzle expresses as SQL.
export const instanceExport = pgTable(
	"instance_export",
	{
		id: id(),
		state: text("state", { enum: EXPORT_STATES }).notNull().default("queued"),
		requestedBy: uuid("requested_by").references(() => user.id, {
			onDelete: "set null",
		}),
		requestedAt: instantTz("requested_at").notNull(),
		/** The attempt that builds the file; only the latest one may finish it. */
		runId: uuid("run_id"),
		finishedAt: instantTz("finished_at"),
		expiresAt: instantTz("expires_at"),
		fileId: uuid("file_id")
			.unique()
			.references(() => storedFile.id),
		claimId: uuid("claim_id"),
		claimUntil: instantTz("claim_until"),
	},
	(table) => [
		uniqueIndex("instance_export_one_active")
			.on(sql`(true)`)
			.where(sql`${table.state} IN ('queued', 'running')`),
		index("instance_export_requested_at").on(table.requestedAt),
		check(
			"instance_export_state",
			sql`${table.state} IN ('queued', 'running', 'ready', 'downloading', 'downloaded', 'expired', 'failed')`,
		),
		check(
			"instance_export_file",
			sql`(${table.state} IN ('ready', 'downloading')) = (${table.fileId} IS NOT NULL)`,
		),
		check(
			"instance_export_expiry",
			sql`${table.fileId} IS NULL OR ${table.expiresAt} IS NOT NULL`,
		),
		check(
			"instance_export_claim",
			sql`(${table.state} = 'downloading') = (${table.claimId} IS NOT NULL) AND (${table.claimId} IS NULL) = (${table.claimUntil} IS NULL)`,
		),
	],
);
