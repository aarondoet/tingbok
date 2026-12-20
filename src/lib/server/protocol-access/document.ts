/**
 * The document of a protocol: its compacted Yjs state, the update log above it and
 * its saved versions. This module owns the text tables (`document_state`, `document_version`) and the
 * published text columns: nothing else reads them (lint rule `tingbok/no-protocol-text-reads`). The
 * collaboration store and compaction call these functions; text leaves the server only through
 * `readProtocolText` (`access.ts`), or through the room, whose admission the collaboration access
 * check decides.
 */
import * as Y from "@y/y";
import { and, eq, lte, sql } from "drizzle-orm";
import type { Database, Transaction } from "../db/client.ts";
import {
	documentState,
	documentUpdate,
	documentVersion,
	type VersionSpan,
} from "../db/schema/index.ts";
import { protocolLockKey } from "../collab/keys.ts";

/** The name of the protocol's one shared type: the full Markdown, front matter included. */
export const SOURCE_TEXT = "source";

/** Something queries run on: the pool, or a transaction. */
export type Reader = Database | Transaction;

/** The document of a protocol as the server holds it, and the last update id it covers. */
export type LoadedDocument = {
	doc: Y.Doc;
	/** The last update id the document holds; 0 for a protocol with no log at all. */
	upToId: number;
};

/** A saved version of the text (history, diffs and restore). */
export type VersionInput = {
	protocolId: string;
	upToId: number;
	kind: "auto" | "named" | "publish";
	label?: string;
	markdown: string;
	/** Who wrote each run of `markdown`; omitted for a version written without attribution. */
	spans?: VersionSpan[];
	/** For a restore: the version whose text it restored. */
	restoredFromId?: string;
	createdBy?: string;
};

/**
 * Rebuilds the document of a protocol from its compacted state and the newer updates, in one
 * REPEATABLE READ transaction, so a compaction running meanwhile cannot tear the read.
 */
export async function loadDocument(
	database: Database,
	protocolId: string,
): Promise<LoadedDocument> {
	return database.transaction((tx) => readDocument(tx, protocolId), {
		isolationLevel: "repeatable read",
	});
}

/**
 * Rebuilds the document on `reader` without opening a transaction of its own. A caller already in a
 * transaction takes `lockProtocolShared` first, so a compaction cannot tear the read.
 */
export async function readDocument(
	reader: Reader,
	protocolId: string,
): Promise<LoadedDocument> {
	const state = await reader.query.documentState.findFirst({
		where: { protocolId },
	});
	const updates = await reader.query.documentUpdate.findMany({
		where: { protocolId, id: { gt: state?.upToId ?? 0 } },
		orderBy: { id: "asc" },
	});
	const doc = new Y.Doc();
	if (state) Y.applyUpdate(doc, state.state);
	for (const row of updates) Y.applyUpdate(doc, row.update);
	return { doc, upToId: updates.at(-1)?.id ?? state?.upToId ?? 0 };
}

/** The client IDs of `yieldToTyping`: the top 2^32 of the 2^53 that Yjs draws its own from. */
const YIELDING_CLIENTS = 2 ** 32;

/**
 * Makes the coming edits of a loaded document lose against typing. When two people insert at the same place
 * at the same time, Yjs puts the text of the higher client ID last. With an ID above those of the editors, what
 * the server adds at the end of a line comes after the letters being typed there and never splits a word.
 */
export function yieldToTyping(doc: Y.Doc): void {
	const [offset] = crypto.getRandomValues(new Uint32Array(1));
	doc.clientID = Number.MAX_SAFE_INTEGER - YIELDING_CLIENTS + 1 + offset!;
}

/** The shared lock of an append: taken before the id is allocated, held until the commit. */
export async function lockProtocolShared(
	tx: Transaction,
	protocolId: string,
): Promise<void> {
	// raw-sql: a per-protocol advisory lock; Drizzle has no helper for pg_advisory_xact_lock_shared.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${protocolLockKey(protocolId)}, 0))`,
	);
}

/**
 * The exclusive lock of a protocol's log: taken by a change that must see the log as it stands and
 * must not run beside another append (the agenda lock's check and its lock). Compaction takes it too.
 */
export async function lockProtocolExclusive(
	tx: Transaction,
	protocolId: string,
): Promise<void> {
	// raw-sql: a per-protocol advisory lock; Drizzle has no helper for pg_advisory_xact_lock.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${protocolLockKey(protocolId)}, 0))`,
	);
}

/**
 * The last update id merged into the compacted state, or `undefined` when nothing has been merged.
 * A room whose watermark is below it has to reload, because the updates it needs are gone.
 */
export async function mergedUpTo(
	reader: Database | Transaction,
	protocolId: string,
): Promise<number | undefined> {
	const state = await reader.query.documentState.findFirst({
		columns: { upToId: true },
		where: { protocolId },
	});
	return state?.upToId;
}

/**
 * Merges the updates up to the newest one into `document_state` and deletes them, in one transaction
 * under the protocol's exclusive advisory lock. Appends take that lock shared, so no update of the
 * protocol can be uncommitted while the merge reads the log. Returns the number of updates merged;
 * 0 when the log had nothing to merge.
 */
export async function compactDocument(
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

/** Stores a version of the text. Resolves with its id. */
export async function saveVersion(
	database: Reader,
	input: VersionInput,
): Promise<string> {
	const [row] = await database
		.insert(documentVersion)
		.values({
			protocolId: input.protocolId,
			upToId: input.upToId,
			kind: input.kind,
			label: input.label ?? null,
			markdown: input.markdown,
			spans: input.spans ?? null,
			restoredFromId: input.restoredFromId ?? null,
			createdBy: input.createdBy ?? null,
		})
		.returning({ id: documentVersion.id });
	return row!.id;
}

/** The current Markdown of a protocol: the text of its `source` type, as the server holds it. */
export async function currentSource(
	database: Database,
	protocolId: string,
): Promise<string> {
	const { doc } = await loadDocument(database, protocolId);
	return doc.get(SOURCE_TEXT).toString();
}

/**
 * The protocols whose text is newer than their projection: the newest update id (or, after a
 * compaction, the state's) differs from `indexed_up_to_id`.
 */
export async function staleProtocols(
	database: Database,
	limit = 200,
): Promise<string[]> {
	// raw-sql: compares each protocol's watermark with the newest of two tables, which db.query cannot express.
	const rows = await database.execute<{ id: string }>(sql`
		SELECT p.id FROM protocol p
		WHERE p.indexed_up_to_id IS DISTINCT FROM COALESCE(
			(SELECT max(u.id) FROM document_update u WHERE u.protocol_id = p.id),
			(SELECT s.up_to_id FROM document_state s WHERE s.protocol_id = p.id)
		)
		ORDER BY p.created_at
		LIMIT ${limit}
	`);
	return [...rows].map((r) => r.id);
}

/** The id of the newest update of a protocol's text (after a compaction, the state's); 0 for none. */
export async function newestUpdateId(
	reader: Reader,
	protocolId: string,
): Promise<number> {
	const update = await reader.query.documentUpdate.findFirst({
		columns: { id: true },
		where: { protocolId },
		orderBy: { id: "desc" },
	});
	if (update) return update.id;
	return (await mergedUpTo(reader, protocolId)) ?? 0;
}
