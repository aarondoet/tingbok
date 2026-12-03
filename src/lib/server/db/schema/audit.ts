import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	index,
	inet,
	jsonb,
	pgSequence,
	pgTable,
	text,
} from "drizzle-orm/pg-core";
import { id } from "../columns.ts";
import { instantTz } from "../types.ts";

/*
 * The audit log (SPEC §10.6, ADR 0024): an append-only, hash-chained record of security-relevant
 * actions. Triggers in the database do the bookkeeping, so no writer can get it wrong:
 *
 * - `audit_log_append` (before insert) takes the append lock (`AUDIT_LOCK`), assigns `seq` from
 *   `audit_log_seq`, links `prev_hash` to the newest entry and computes `hash` with
 *   `audit_row_hash()`. Whatever an insert says for these three columns is replaced.
 * - `audit_log_guard` rejects every UPDATE and TRUNCATE, and every DELETE except by the login
 *   named in `audit_purge_login`.
 * - `audit_session_login` (after insert on `session`) writes the sign-in entry in the same
 *   transaction as the session.
 */

/** The chain order of audit entries, assigned under the append lock. */
export const auditLogSeq = pgSequence("audit_log_seq");

/** The kinds of actor an audit entry names. */
export const AUDIT_ACTOR_KINDS = [
	"user",
	"token",
	"system",
	"plugin",
	"anonymous",
] as const;

// raw-sql: check constraints and placeholder defaults; Drizzle expresses both as SQL.
export const auditLog = pgTable(
	"audit_log",
	{
		id: id(),
		/** The position in the chain (set by the append trigger). */
		seq: bigint("seq", { mode: "number" })
			.notNull()
			.unique()
			.default(sql`0`),
		at: instantTz("at")
			.notNull()
			.default(sql`now()`),
		actorKind: text("actor_kind", { enum: AUDIT_ACTOR_KINDS }).notNull(),
		actorId: text("actor_id"),
		/** `namespace:verb`, e.g. `core:auth.login`. */
		action: text("action").notNull(),
		targetKind: text("target_kind"),
		targetId: text("target_id"),
		/** Details of the action, with secrets redacted before writing. */
		metadata: jsonb("metadata")
			.$type<Record<string, unknown>>()
			.notNull()
			.default({}),
		ip: inet("ip"),
		userAgent: text("user_agent"),
		requestId: text("request_id"),
		/** The previous entry's hash (set by the append trigger). */
		prevHash: text("prev_hash").notNull().default(""),
		/** This entry's hash over every column and `prev_hash` (set by the append trigger). */
		hash: text("hash").notNull().default(""),
	},
	(table) => [
		index("audit_log_at_idx").on(table.at),
		index("audit_log_action_idx").on(table.action, table.seq),
		check(
			"audit_log_actor_kind",
			sql`${table.actorKind} IN ('user', 'token', 'system', 'plugin', 'anonymous')`,
		),
		check("audit_log_action", sql`${table.action} ~ '^[^:\\s]+:\\S+$'`),
	],
);

/**
 * The one login that may delete audit entries (the purge), written by every migration run from
 * the configuration (`DB_AUDIT_PURGE_USER`, else `DB_MIGRATE_USER`, else `DB_USER`). The app login
 * may only read it.
 */
// raw-sql: a check constraint keeps the table to one row; Drizzle expresses checks as SQL.
export const auditPurgeLogin = pgTable(
	"audit_purge_login",
	{
		id: boolean("id").primaryKey().default(true),
		login: text("login").notNull(),
	},
	(table) => [check("audit_purge_login_one_row", sql`${table.id}`)],
);
