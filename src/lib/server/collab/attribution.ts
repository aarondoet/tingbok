/**
 * Who wrote what in a protocol's text (ADR 0008, SPEC §6.4). The server records, for every update it
 * appends, the Yjs ids the update inserted and deleted, with the connection's user and the time. The
 * author is the authenticated user of the connection, never the client ID the update carries, so a
 * client cannot claim another person's edits by choosing a clientID.
 *
 * - `recordAttribution` runs in the transaction that appends the update (`store.ts`), so an update
 *   and its attribution commit together or not at all.
 * - `blame` renders the current text with the author of each piece. It reads the document from the
 *   collaboration store and the attribution rows, which outlive compaction (the log rows they
 *   describe are deleted, the rows are not).
 *
 * `blame` returns the text of the protocol. It is internal: callers must check
 * `core:protocol.read-internal` before they return it to anyone.
 */
import * as Y from "@y/y";
import type { Transaction } from "../db/client.ts";
import {
	documentAttribution,
	type DocumentAttributionRow,
	type VersionSpan,
} from "../db/schema/index.ts";
import type { Reader } from "../protocol-access/document.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { LoadedDocument, RecordAttribution } from "./store.ts";

/**
 * Who wrote a piece of text. `user` with a null `userId` means the user has since been deleted. `api`
 * is a system API key's update (SPEC §10.7): it names the key, never a user.
 */
export type Author =
	| { kind: "user"; userId: string | null }
	| { kind: "system" }
	| { kind: "api"; keyId: string | null }
	| { kind: "unknown" };

/** A run of the current text with its author and the time its update was accepted. */
export type BlameSegment = {
	text: string;
	author: Author;
	/** Null for text that no recorded update inserted (it predates attribution). */
	at: Temporal.Instant | null;
};

/** What the attribution of an inserted id carries: who, and when. */
type Attribution = { author: Author; at: Temporal.Instant };

/** Stores the attribution of one update. The id sets are Yjs's own encoding of the update's ids. */
export const recordAttribution: RecordAttribution = async (
	tx: Transaction,
	record,
) => {
	const ids = Y.createContentIdsFromUpdate(record.update);
	await tx.insert(documentAttribution).values({
		protocolId: record.protocolId,
		updateId: record.updateId,
		userId: record.userId,
		apiKeyId: record.apiKeyId,
		actorKind: record.actor,
		inserts: Y.encodeIdSet(ids.inserts),
		deletes: Y.encodeIdSet(ids.deletes),
	});
};

function attributionOf(row: DocumentAttributionRow): Attribution {
	const author: Author =
		row.actorKind === "system"
			? { kind: "system" }
			: row.actorKind === "api"
				? { kind: "api", keyId: row.apiKeyId }
				: { kind: "user", userId: row.userId };
	return { author, at: row.createdAt };
}

/**
 * The author of every id the log inserted. Rows are taken in update order and an id counts for the
 * first update that inserted it: a later update may carry ids the document already has (a resend, or a
 * client reusing another client's ID), and those must not change the author.
 */
export function authorMap(
	rows: readonly DocumentAttributionRow[],
): ReturnType<typeof Y.createContentMap> {
	let seen = Y.createIdSet();
	const parts = rows.map((row) => {
		const inserts = Y.decodeIdSet(row.inserts);
		const first = Y.diffIdSet(inserts, seen);
		seen = Y.mergeIdSets([seen, inserts]);
		const attribution = Y.createContentAttribute(
			"attribution",
			attributionOf(row),
		);
		return Y.createContentMap(Y.createIdMapFromIdSet(first, [attribution]));
	});
	return Y.mergeContentMaps(parts);
}

/**
 * The segments of a rendered delta that carry text. Deletions are not part of the current text. The
 * author is `unknown` when no recorded update inserted the text.
 */
function segmentsOf(delta: { children: Iterable<unknown> }): BlameSegment[] {
	const segments: BlameSegment[] = [];
	for (const child of delta.children as Iterable<RenderedChild>) {
		if (typeof child.insert !== "string") continue;
		const attribution = child.attribution?.attribution as
			Attribution | undefined;
		segments.push({
			text: child.insert,
			author: attribution?.author ?? { kind: "unknown" },
			at: attribution?.at ?? null,
		});
	}
	return segments;
}

type RenderedChild = {
	insert?: unknown;
	attribution?: { attribution?: unknown };
};

/**
 * The spans a version stores for blame segments: one per segment, in text order, so the lengths add
 * up to the text's length.
 */
export function spansOf(segments: readonly BlameSegment[]): VersionSpan[] {
	return segments.map((segment) => ({
		length: segment.text.length,
		author: segment.author.kind,
		userId: segment.author.kind === "user" ? segment.author.userId : null,
		keyId: segment.author.kind === "api" ? segment.author.keyId : null,
		at: segment.at?.toString() ?? null,
	}));
}

export type BlameDeps = {
	/** Where the attribution rows are read: the pool, or the transaction that wrote the last update. */
	database: Reader;
	/** The collaboration store's `load`: the current document of the protocol. */
	load: (protocolId: string) => Promise<LoadedDocument>;
};

/**
 * Who wrote each part of the current text of `textName` in the protocol's document. The document is
 * loaded before the attribution rows are read, so every update in the document has its row: a row is
 * committed with its update.
 */
export async function blame(
	{ database, load }: BlameDeps,
	protocolId: string,
	textName: string,
): Promise<BlameSegment[]> {
	const { doc } = await load(protocolId);
	return blameOf(database, doc, protocolId, textName);
}

/**
 * The segments of `textName` in an already loaded `doc`, with the authors from the attribution rows
 * of the protocol. A caller that also needs the document's last update id loads the document itself
 * and calls this.
 */
export async function blameOf(
	database: Reader,
	doc: Y.Doc,
	protocolId: string,
	textName: string,
): Promise<BlameSegment[]> {
	const rows = await database.query.documentAttribution.findMany({
		where: { protocolId },
		orderBy: { updateId: "asc" },
	});
	const renderer = Y.createAttributionsRenderer(authorMap(rows));
	const delta = doc.get(textName).toDelta({ renderer });
	return segmentsOf(delta);
}
