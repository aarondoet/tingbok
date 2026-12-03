/**
 * The audit log's hash chain (ADR 0024): every entry carries the hash of the one before it
 * (`prev_hash`) and its own hash over all of its columns (`hash`, from `audit_row_hash()` in the
 * database). `verifyAuditChain` recomputes both; `purgeAudit` removes the oldest entries and records
 * where the remaining chain starts, so a verification after a purge still detects removed entries.
 */
import { asc, gt, lt, sql } from "drizzle-orm";
import type { Temporal } from "#lib/time/temporal.ts";
import type { Database } from "../db/client.ts";
import { auditLog } from "../db/schema/audit.ts";
import { type AuditActor, appendAudit } from "./log.ts";

/**
 * The advisory lock key of audit appends ("tingbok" and 2 as one 64-bit number); the append
 * trigger in `drizzle/*_audit-triggers` takes the same key.
 */
export const AUDIT_LOCK = "8388077803380304642";

/** The `prev_hash` of the first entry ever written. */
export const GENESIS = "0".repeat(64);

/** The action of a purge's own entry, which records the purge's anchor. */
export const PURGED_ACTION = "core:audit.purged";

// raw-sql: the hash is recomputed by the same database function the append trigger uses.
const recomputedHash = sql<string>`audit_row_hash(${auditLog.seq}, ${auditLog.id}, ${auditLog.at}, ${auditLog.actorKind}, ${auditLog.actorId}, ${auditLog.action}, ${auditLog.targetKind}, ${auditLog.targetId}, ${auditLog.metadata}, ${auditLog.ip}, ${auditLog.userAgent}, ${auditLog.requestId}, ${auditLog.prevHash})`;

export type VerifyFailure = {
	seq: number;
	id: string;
	/**
	 * `hash`: the entry was changed. `link`: an entry before it was removed or changed.
	 * `anchor`: the chain does not start where the last purge left it (entries were removed).
	 */
	reason: "hash" | "link" | "anchor";
};

export type VerifyResult =
	| { ok: true; checked: number }
	| { ok: false; checked: number; failure: VerifyFailure };

/**
 * Recomputes the chain from the oldest entry to the newest, in one consistent snapshot, and
 * reports the first entry that does not match.
 */
export async function verifyAuditChain(
	db: Database,
	{ batchSize = 1000 }: { batchSize?: number } = {},
): Promise<VerifyResult> {
	return db.transaction(
		async (tx) => {
			const purge = await tx.query.auditLog.findFirst({
				where: { action: PURGED_ACTION },
				orderBy: { seq: "desc" },
				columns: { metadata: true },
			});
			let expectedPrev =
				typeof purge?.metadata.anchor === "string"
					? purge.metadata.anchor
					: GENESIS;
			let first = true;
			let checked = 0;
			let after = 0;
			for (;;) {
				const rows = await tx
					.select({
						seq: auditLog.seq,
						id: auditLog.id,
						prevHash: auditLog.prevHash,
						hash: auditLog.hash,
						expected: recomputedHash,
					})
					.from(auditLog)
					.where(gt(auditLog.seq, after))
					.orderBy(asc(auditLog.seq))
					.limit(batchSize);
				for (const row of rows) {
					const fail = (reason: VerifyFailure["reason"]): VerifyResult => ({
						ok: false,
						checked,
						failure: { seq: row.seq, id: row.id, reason },
					});
					if (row.hash !== row.expected) return fail("hash");
					if (row.prevHash !== expectedPrev) {
						return fail(first ? "anchor" : "link");
					}
					first = false;
					checked++;
					expectedPrev = row.hash;
					after = row.seq;
				}
				if (rows.length < batchSize) return { ok: true, checked };
			}
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
}

export type PurgeResult = {
	deleted: number;
	/** The `prev_hash` the remaining chain starts with. */
	anchor: string;
};

/**
 * Deletes the entries written before `before`, oldest first and stopping at the first newer entry
 * (so no newer entry is ever removed; the newest entry always stays, so the chain goes on), and
 * appends a `core:audit.purged` entry with the cutoff, the count and the anchor, at `clock()`, in
 * one transaction. `db` must be logged in as the audit purge login
 * (`dbConnectionOptions(config, "audit-purge")`): the audit log's guard refuses everyone else.
 */
export async function purgeAudit(
	db: Database,
	{
		before,
		actor,
		clock,
	}: {
		before: Temporal.Instant;
		actor: AuditActor;
		clock: () => Temporal.Instant;
	},
): Promise<PurgeResult> {
	return db.transaction(async (tx) => {
		// raw-sql: the append lock, so no entry is linked to one this purge removes.
		await tx.execute(sql`SELECT pg_advisory_xact_lock(${AUDIT_LOCK}::bigint)`);
		// The oldest entry that stays: the first one written at or after the cutoff, or else the
		// newest, which the purge's own entry links to.
		const kept =
			(await tx.query.auditLog.findFirst({
				where: { at: { gte: before } },
				orderBy: { seq: "asc" },
				columns: { seq: true, prevHash: true },
			})) ??
			(await tx.query.auditLog.findFirst({
				orderBy: { seq: "desc" },
				columns: { seq: true, prevHash: true },
			}));
		const anchor = kept?.prevHash ?? GENESIS;
		const removed = kept ? lt(auditLog.seq, kept.seq) : undefined;
		const deleted = await tx.$count(auditLog, removed);
		await tx.delete(auditLog).where(removed);
		await appendAudit(
			tx,
			{
				action: PURGED_ACTION,
				actor,
				metadata: { before: before.toString(), deleted, anchor },
			},
			clock,
		);
		return { deleted, anchor };
	});
}
