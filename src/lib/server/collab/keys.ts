/**
 * Shared constants of the collaboration log: the compaction job, its thresholds and the lock keys.
 * Kept apart from the store and the compaction so that neither imports the other.
 */

/** The keyed job that compacts one protocol's log; its key is the protocol id. */
export const COMPACT_JOB = "core:collab/compact";

/** A protocol whose log holds this many updates (since its last compaction) gets a compaction job. */
export const COMPACT_AFTER_UPDATES = 500;

/**
 * Catch-up re-reads this many ids below the watermark. `bigserial` ids commit out of order, so an
 * update can become visible after a newer one; re-applying an update is harmless (Yjs is idempotent).
 */
export const CATCH_UP_OVERLAP = 1000;

/**
 * The advisory lock of a protocol's log: appends take it shared, compaction takes it exclusively.
 * The key is hashed to the 64-bit lock space with `hashtextextended`.
 */
export function protocolLockKey(protocolId: string): string {
	return `collab:${protocolId}`;
}
