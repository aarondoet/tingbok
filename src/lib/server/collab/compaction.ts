/**
 * Compaction of a protocol's update log (SPEC §6.4): the updates up to the newest one are merged
 * into `document_state` and deleted, in one transaction, under the protocol's exclusive advisory lock.
 * Appends take that lock shared, so no update of the protocol can be uncommitted while the merge reads
 * the log. A second compactor waits for the lock and then finds nothing to merge.
 */
import * as Y from "@y/y";
import { and, eq, lte, sql } from "drizzle-orm";
import type { Database, Transaction } from "../db/client.ts";
import { documentState, documentUpdate } from "../db/schema/index.ts";
import type { JobDefinition } from "../jobs/types.ts";
import { COMPACT_JOB, protocolLockKey } from "./keys.ts";

export { COMPACT_JOB };

export type CompactData = { protocolId: string };

/** The number of updates merged; 0 when the log had nothing to merge. */
export async function compactProtocol(
	database: Database,
	protocolId: string,
): Promise<number> {
	return database.transaction(async (tx: Transaction) => {
		// raw-sql: the protocol's exclusive advisory lock; Drizzle has no helper for pg_advisory_xact_lock.
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${protocolLockKey(protocolId)}, 0))`,
		);
		const state = await tx.query.documentState.findFirst({
			where: { protocolId },
		});
		const updates = await tx.query.documentUpdate.findMany({
			where: { protocolId, id: { gt: state?.upToId ?? 0 } },
			orderBy: { id: "asc" },
		});
		const last = updates.at(-1);
		if (!last) return 0;
		const doc = new Y.Doc();
		if (state) Y.applyUpdate(doc, state.state);
		for (const row of updates) Y.applyUpdate(doc, row.update);
		const merged = Y.encodeStateAsUpdate(doc);
		const upToId = last.id;
		await tx
			.insert(documentState)
			.values({ protocolId, upToId, state: merged })
			.onConflictDoUpdate({
				target: documentState.protocolId,
				set: { upToId, state: merged },
			});
		await tx
			.delete(documentUpdate)
			.where(
				and(
					eq(documentUpdate.protocolId, protocolId),
					lte(documentUpdate.id, upToId),
				),
			);
		return updates.length;
	});
}

/** The compaction job. Keyed by protocol, so at most one is queued per protocol; it is idempotent. */
export function collabJobs({
	database,
}: {
	database: Database;
}): JobDefinition[] {
	return [
		{
			name: COMPACT_JOB,
			keyed: true,
			retry: {
				limit: 5,
				delaySeconds: 60,
				backoff: true,
				maxDelaySeconds: 3600,
			},
			handler: async (data) => {
				const { protocolId } = data as CompactData;
				await compactProtocol(database, protocolId);
			},
		},
	];
}
