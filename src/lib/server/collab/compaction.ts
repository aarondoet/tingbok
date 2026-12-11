/**
 * Compaction of a protocol's update log: the updates up to the newest one are merged
 * into the compacted state and deleted, in one transaction, under the protocol's exclusive advisory
 * lock (`compactDocument` in `protocol-access`, which owns the state table).
 */
import type { Database } from "../db/client.ts";
import type { JobDefinition } from "../jobs/types.ts";
import { compactDocument } from "../protocol-access/document.ts";
import { saveAutoVersion } from "../protocol-access/history.ts";
import { AUTO_VERSION_JOB, COMPACT_JOB } from "./keys.ts";

export { AUTO_VERSION_JOB, COMPACT_JOB };

export type CompactData = { protocolId: string };

/** The number of updates merged; 0 when the log had nothing to merge. */
export function compactProtocol(
	database: Database,
	protocolId: string,
): Promise<number> {
	return compactDocument(database, protocolId);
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
				// A compaction marks a long editing stretch: it also gets an automatic version.
				if ((await compactProtocol(database, protocolId)) > 0) {
					await saveAutoVersion(database, protocolId);
				}
			},
		},
		{
			name: AUTO_VERSION_JOB,
			keyed: true,
			retry: {
				limit: 5,
				delaySeconds: 60,
				backoff: true,
				maxDelaySeconds: 3600,
			},
			handler: async (data) => {
				const { protocolId } = data as CompactData;
				await saveAutoVersion(database, protocolId);
			},
		},
	];
}
