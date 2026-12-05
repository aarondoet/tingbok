/**
 * The `stored_file` protocol (SPEC §3.6 A5, ADR 0026): reserve, write, commit; and delete. Each
 * step is its own small function, so a test can stop the flow at any point, which is how a crash
 * between two steps is simulated. The database steps use `db.query` or the typed builders; the
 * storage write goes through the `Storage` interface.
 */
import { and, eq, inArray, lte } from "drizzle-orm";
import type { Database, Transaction } from "../db/client.ts";
import { storedFile } from "../db/schema/stored-file.ts";
import type { Temporal } from "#lib/time/temporal.ts";
import { StagedFileGoneError, StorageError } from "./errors.ts";
import { newObjectKey } from "./keys.ts";
import type { Storage } from "./types.ts";

/** What the protocol needs: the database, the storage, the grace period and the clock. */
export type StoredFileDeps = {
	database: Database;
	storage: Storage;
	pendingGraceSeconds: number;
	clock: () => Temporal.Instant;
};

/** A reserved file: its row is `pending` and its object may not exist yet. */
export type ReservedFile = { id: string; storageKey: string };

/** An uploaded file whose object is in storage, ready to be committed by a business transaction. */
export type StagedFile = ReservedFile & {
	mime: string;
	size: number;
	sha256: string;
};

/** Step 1: inserts a `pending` row for a new object and commits it (no transaction is held open). */
export async function reserveStoredFile(
	deps: StoredFileDeps,
	{ kind, mime }: { kind: string; mime: string },
): Promise<ReservedFile> {
	const now = deps.clock();
	const [row] = await deps.database
		.insert(storedFile)
		.values({
			storageKey: newObjectKey(),
			mime,
			kind,
			createdAt: now,
			deleteAfter: now.add({ seconds: deps.pendingGraceSeconds }),
		})
		.returning({ id: storedFile.id, storageKey: storedFile.storageKey });
	if (!row) throw new StorageError("The reservation was not inserted");
	return row;
}

/**
 * Step 4: links an uploaded file to the business change, inside the caller's transaction. Fails
 * with `StagedFileGoneError` when the reservation was abandoned in the meantime, so the business
 * change rolls back rather than pointing at a file that is being removed.
 */
export async function commitStoredFile(
	tx: Transaction,
	staged: StagedFile,
): Promise<void> {
	const rows = await tx
		.update(storedFile)
		.set({ state: "committed", size: staged.size, sha256: staged.sha256 })
		.where(and(eq(storedFile.id, staged.id), eq(storedFile.state, "pending")))
		.returning({ id: storedFile.id });
	if (rows.length === 0) {
		throw new StagedFileGoneError(`Stored file ${staged.id} was abandoned`);
	}
}

/**
 * Deletion, inside the caller's transaction: a committed file is marked `deleting`. The cleanup
 * job removes the object and then the row, so the file is never deleted before its row says so.
 */
export async function markStoredFileDeleting(
	tx: Transaction,
	id: string,
	now: Temporal.Instant,
): Promise<void> {
	const rows = await tx
		.update(storedFile)
		.set({ state: "deleting", deleteAfter: now })
		.where(and(eq(storedFile.id, id), eq(storedFile.state, "committed")))
		.returning({ id: storedFile.id });
	if (rows.length === 0) {
		throw new StorageError(`Stored file ${id} is not committed`);
	}
}

/**
 * Marks a reservation whose write failed as `deleting`, so the cleanup job removes it at once
 * instead of after the grace period. Only a `pending` row is changed.
 */
export async function abandonReservation(
	deps: StoredFileDeps,
	id: string,
): Promise<void> {
	await deps.database
		.update(storedFile)
		.set({ state: "deleting", deleteAfter: deps.clock() })
		.where(and(eq(storedFile.id, id), eq(storedFile.state, "pending")));
}

/** The pending rows whose grace period has ended, for the cleanup job. */
export function staleReservations(
	database: Database,
	now: Temporal.Instant,
	limit: number,
) {
	return database.query.storedFile.findMany({
		where: { state: "pending", deleteAfter: { lte: now } },
		columns: { id: true },
		limit,
	});
}

/** The `deleting` rows, for the cleanup job. */
export function deletingFiles(database: Database, limit: number) {
	return database.query.storedFile.findMany({
		where: { state: "deleting" },
		columns: { id: true, storageKey: true },
		limit,
	});
}

/** The rows among these keys, for the orphan sweep. */
export function filesNamed(database: Database, storageKeys: string[]) {
	return database.query.storedFile.findMany({
		where: { storageKey: { in: storageKeys } },
		columns: { storageKey: true },
	});
}

/** Marks the given pending rows `deleting` if they are still pending and stale. */
export function markStaleDeleting(
	database: Database,
	ids: string[],
	now: Temporal.Instant,
) {
	return database
		.update(storedFile)
		.set({ state: "deleting", deleteAfter: now })
		.where(
			and(
				inArray(storedFile.id, ids),
				eq(storedFile.state, "pending"),
				lte(storedFile.deleteAfter, now),
			),
		)
		.returning({ id: storedFile.id });
}

/** Removes a `deleting` row once its object is gone. */
export async function removeDeletingRow(
	database: Database,
	id: string,
): Promise<void> {
	await database
		.delete(storedFile)
		.where(and(eq(storedFile.id, id), eq(storedFile.state, "deleting")));
}
