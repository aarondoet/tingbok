import { Temporal } from "#lib/time/temporal.ts";

/**
 * Shared constants of the collaboration log: the compaction job, its thresholds and the lock keys.
 * Kept apart from the store and the compaction so that neither imports the other.
 */

/** The keyed job that compacts one protocol's log; its key is the protocol id. */
export const COMPACT_JOB = "core:collab/compact";

/** The keyed job that writes an automatic version of one protocol; its key is the protocol id. */
export const AUTO_VERSION_JOB = "core:collab/auto-version";

/** An update queues an automatic version this long after it, unless one is queued already. */
export const AUTO_VERSION_DELAY = Temporal.Duration.from({ minutes: 10 });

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

/** The keyed job that indexes one protocol; its key is the protocol id. */
export const INDEX_JOB = "core:indexer/index";

/** The scheduled job that queues an index job for every protocol whose projection is stale. */
export const REINDEX_JOB = "core:indexer/reindex";

/** An update queues an index job this long after it, unless one is queued already (the throttle). */
export const INDEX_DELAY = Temporal.Duration.from({ seconds: 2 });

/** The keyed job that compiles one protocol's tracked items; its key is the protocol id. */
export const COMPILE_JOB = "core:indexer/compile";

/** A queued compile waits until nobody has typed for this long, so it numbers finished lines. */
export const COMPILE_PAUSE = Temporal.Duration.from({ seconds: 2 });

/** A compile waits for a pause at most this long; then it runs while people type. */
export const COMPILE_MAX_WAIT = Temporal.Duration.from({ seconds: 15 });
