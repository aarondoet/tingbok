/**
 * The cleanup routines of stored files (SPEC §10.3, ADR 0026). Each one is idempotent and runs in
 * batches, so an interrupted or repeated run finishes the work:
 *
 * - `cleanupPending` marks reservations whose grace period has ended as `deleting` (a compare-and-set
 *   on `pending`, so a late commit fails instead of linking a file that is being removed), then
 *   removes them with `cleanupDeleting`;
 * - `cleanupDeleting` removes the object of each `deleting` row, then the row;
 * - `cleanupOrphans` removes objects that no row names, once they are older than the orphan grace
 *   period (this also removes temporary files left by a crashed local write).
 */
import { Temporal } from "#lib/time/temporal.ts";
import type { Database } from "../db/client.ts";
import type { Storage, StorageObject } from "./types.ts";
import {
	deletingFiles,
	filesNamed,
	markStaleDeleting,
	removeDeletingRow,
	staleReservations,
} from "./stored-file.ts";

const BATCH = 100;

export type CleanupDeps = {
	database: Database;
	storage: Storage;
	clock: () => Temporal.Instant;
};

/** Returns the number of reservations abandoned. */
export async function cleanupPending({
	database,
	storage,
	clock,
}: CleanupDeps): Promise<number> {
	const now = clock();
	let abandoned = 0;
	for (;;) {
		const stale = await staleReservations(database, now, BATCH);
		if (stale.length === 0) break;
		const marked = await markStaleDeleting(
			database,
			stale.map((row) => row.id),
			now,
		);
		abandoned += marked.length;
	}
	await cleanupDeleting({ database, storage });
	return abandoned;
}

/** Returns the number of files removed. */
export async function cleanupDeleting({
	database,
	storage,
}: Pick<CleanupDeps, "database" | "storage">): Promise<number> {
	let removed = 0;
	for (;;) {
		const rows = await deletingFiles(database, BATCH);
		if (rows.length === 0) return removed;
		for (const row of rows) {
			await storage.delete(row.storageKey);
			await removeDeletingRow(database, row.id);
			removed += 1;
		}
	}
}

export type OrphanDeps = CleanupDeps & { graceSeconds: number };

/** Returns the number of objects removed. */
export async function cleanupOrphans({
	database,
	storage,
	clock,
	graceSeconds,
}: OrphanDeps): Promise<number> {
	const cutoff = clock().subtract({ seconds: graceSeconds });
	let removed = 0;
	let batch: StorageObject[] = [];

	const sweep = async (): Promise<void> => {
		const named = new Set(
			(
				await filesNamed(
					database,
					batch.map((object) => object.key),
				)
			).map((row) => row.storageKey),
		);
		for (const object of batch) {
			if (named.has(object.key)) continue;
			await storage.delete(object.key);
			removed += 1;
		}
		batch = [];
	};

	for await (const object of storage.list()) {
		if (Temporal.Instant.compare(object.lastModified, cutoff) > 0) continue;
		batch.push(object);
		if (batch.length >= BATCH) await sweep();
	}
	if (batch.length > 0) await sweep();
	return removed;
}
