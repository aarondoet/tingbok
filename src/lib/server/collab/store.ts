/**
 * The persistence of a protocol's collaboration log (ADR 0007). It holds no state of its
 * own: every answer comes from PostgreSQL, so any instance can serve any protocol.
 *
 * - `append` writes one update, its attribution (through `recordAttribution`, see `attribution.ts`)
 *   and the bus message in one transaction. It resolves only after the commit, so the caller
 *   acknowledges the client after it.
 * - `load` rebuilds a document from the compacted state and the newer updates in one REPEATABLE READ
 *   transaction, so a compaction running meanwhile cannot tear the read.
 * - `readSince` is the catch-up read. It returns the updates above a watermark minus an overlap, or
 *   asks for a reload when compaction has merged updates the watermark still needs.
 */
import * as Y from "@y/y";
import type { Database, Transaction } from "../db/client.ts";
import { documentUpdate, DOCUMENT_UPDATE_ACTORS } from "../db/schema/index.ts";
import type { Bus } from "../bus/types.ts";
import type { Jobs } from "../jobs/types.ts";
import {
	loadDocument,
	lockProtocolShared,
	mergedUpTo,
	readDocument,
	SOURCE_TEXT,
	saveVersion as saveVersionRow,
	type LoadedDocument,
	type VersionInput,
} from "../protocol-access/document.ts";
import { recordAttribution } from "./attribution.ts";
import {
	CATCH_UP_OVERLAP,
	COMPACT_AFTER_UPDATES,
	AUTO_VERSION_DELAY,
	AUTO_VERSION_JOB,
	COMPACT_JOB,
	INDEX_DELAY,
	INDEX_JOB,
} from "./keys.ts";

export type UpdateActor = (typeof DOCUMENT_UPDATE_ACTORS)[number];

/** Who sent an update: a user through an authenticated connection, or the server itself. */
export type UpdateAuthor =
	{ kind: "user"; userId: string } | { kind: "system" };

/** What the attribution store records for one appended update. */
export type AttributionRecord = {
	protocolId: string;
	updateId: number;
	userId: string | null;
	actor: UpdateActor;
	update: Uint8Array;
};

/**
 * Records the attribution of an update in the transaction that appends it. The caller supplies it
 * (`attribution.ts` implements it), so no update is stored without an answer about its author.
 */
export type RecordAttribution = (
	tx: Transaction,
	record: AttributionRecord,
) => Promise<void>;

export type { LoadedDocument, VersionInput };

export type CatchUpUpdate = { id: number; update: Uint8Array };

export type CatchUp =
	| { kind: "updates"; updates: CatchUpUpdate[] }
	/** Compaction has merged updates above the watermark: the caller reloads the document. */
	| { kind: "reload" };

/**
 * The `document.before-store` hook, as the store uses it: `active` says whether any handler runs
 * (so a store without handlers loads nothing), `run` takes the text the update would produce and
 * returns the text to store (a handler's patch), or throws `HookAbort` to veto the update.
 */
export type BeforeStore = {
	active(): boolean;
	run(payload: {
		protocolId: string;
		typeId: string;
		text: string;
	}): Promise<string>;
};

export type CollabStoreDeps = {
	database: Database;
	bus: Pick<Bus, "publish">;
	jobs: Pick<Jobs, "enqueue">;
	recordAttribution: RecordAttribution;
	/** `document.before-store`: checked for each update a person sends (not for the server's own edits). */
	beforeStore?: BeforeStore;
	/** The update count at which a compaction job is queued (default `COMPACT_AFTER_UPDATES`). */
	compactAfter?: number;
};

export type CollabStore = {
	/** Appends one accepted update. Resolves with its id, after the commit. */
	append(
		protocolId: string,
		update: Uint8Array,
		author: UpdateAuthor,
	): Promise<number>;
	/** Appends one accepted update in the caller's transaction; the bus message goes out on its commit. */
	appendIn(
		tx: Transaction,
		protocolId: string,
		update: Uint8Array,
		author: UpdateAuthor,
	): Promise<number>;
	/** Rebuilds the document of a protocol from its compacted state and the newer updates. */
	load(protocolId: string): Promise<LoadedDocument>;
	/** The updates a room with `watermark` has not seen yet, with the overlap re-read. */
	readSince(protocolId: string, watermark: number): Promise<CatchUp>;
	/** Stores a version of the text, for history, diffs and restore. Resolves with its id. */
	saveVersion(input: VersionInput): Promise<string>;
};

export function createCollabStore({
	database,
	bus,
	jobs,
	recordAttribution,
	beforeStore,
	compactAfter = COMPACT_AFTER_UPDATES,
}: CollabStoreDeps): CollabStore {
	/**
	 * The update that turns the text `update` produces into the text a `document.before-store`
	 * handler wants, or nothing when the handlers leave it as it is. A veto throws.
	 */
	async function patchFor(
		tx: Transaction,
		protocolId: string,
		update: Uint8Array,
	): Promise<Uint8Array | undefined> {
		const row = await tx.query.protocol.findFirst({
			columns: { typeId: true },
			where: { id: protocolId },
		});
		// A protocol that is gone fails at the insert below, with its foreign key.
		if (!row) return undefined;
		const { doc } = await readDocument(tx, protocolId);
		Y.applyUpdate(doc, update);
		const source = doc.get(SOURCE_TEXT) as Y.Node;
		const text = source.toString();
		const patched = await beforeStore!.run({
			protocolId,
			typeId: row.typeId,
			text,
		});
		if (patched === text) return undefined;
		const before = Y.encodeStateVector(doc);
		let start = 0;
		while (
			start < text.length &&
			start < patched.length &&
			text[start] === patched[start]
		) {
			start += 1;
		}
		let end = 0;
		while (
			end < text.length - start &&
			end < patched.length - start &&
			text[text.length - 1 - end] === patched[patched.length - 1 - end]
		) {
			end += 1;
		}
		doc.transact(() => {
			source.delete(start, text.length - start - end);
			source.insert(start, patched.slice(start, patched.length - end));
		});
		return Y.encodeStateAsUpdate(doc, before);
	}

	async function appendIn(
		tx: Transaction,
		protocolId: string,
		update: Uint8Array,
		author: UpdateAuthor,
	): Promise<number> {
		await lockProtocolShared(tx, protocolId);
		const patch =
			beforeStore?.active() && author.kind === "user"
				? await patchFor(tx, protocolId, update)
				: undefined;
		const id = await insertUpdate(tx, protocolId, update, author);
		// A handler's change is stored as the server's own edit after the person's update.
		return patch ? insertUpdate(tx, protocolId, patch, { kind: "system" }) : id;
	}

	async function insertUpdate(
		tx: Transaction,
		protocolId: string,
		update: Uint8Array,
		author: UpdateAuthor,
	): Promise<number> {
		const [row] = await tx
			.insert(documentUpdate)
			.values({
				protocolId,
				update,
				userId: author.kind === "user" ? author.userId : null,
				actorKind: author.kind,
			})
			.returning({ id: documentUpdate.id });
		// A one-row insert with RETURNING always returns that row.
		const updateId = row!.id;
		await recordAttribution(tx, {
			protocolId,
			updateId,
			userId: author.kind === "user" ? author.userId : null,
			actor: author.kind,
			update,
		});
		await bus.publish(tx, "collab", `${protocolId}:${updateId}`);
		// A keyed job per protocol: while one is queued, further updates add none, so a version is
		// written at most once per interval while people edit.
		await jobs.enqueue(
			AUTO_VERSION_JOB,
			{ protocolId },
			{ tx, singletonKey: protocolId, delay: AUTO_VERSION_DELAY },
		);
		// The projection follows the text: a keyed job per protocol, delayed so a burst of edits indexes once.
		await jobs.enqueue(
			INDEX_JOB,
			{ protocolId },
			{ tx, singletonKey: protocolId, delay: INDEX_DELAY },
		);
		// Rows of a protocol are the updates since its last compaction, so counting them
		// (up to the threshold) decides whether a compaction is due.
		const pending = await tx.query.documentUpdate.findMany({
			columns: { id: true },
			where: { protocolId },
			limit: compactAfter,
		});
		if (pending.length >= compactAfter) {
			await jobs.enqueue(
				COMPACT_JOB,
				{ protocolId },
				{ tx, singletonKey: protocolId },
			);
		}
		return updateId;
	}

	return {
		appendIn,

		append(protocolId, update, author) {
			return database.transaction((tx) =>
				appendIn(tx, protocolId, update, author),
			);
		},

		load(protocolId) {
			return loadDocument(database, protocolId);
		},

		async readSince(protocolId, watermark) {
			return database.transaction(
				async (tx) => {
					const merged = await mergedUpTo(tx, protocolId);
					// Updates up to the state are merged and gone from the log: a room behind them reloads.
					if (merged !== undefined && watermark < merged) {
						return { kind: "reload" };
					}
					const rows = await tx.query.documentUpdate.findMany({
						columns: { id: true, update: true },
						where: {
							protocolId,
							id: { gt: Math.max(0, watermark - CATCH_UP_OVERLAP) },
						},
						orderBy: { id: "asc" },
					});
					return { kind: "updates", updates: rows };
				},
				{ isolationLevel: "repeatable read" },
			);
		},

		saveVersion(input) {
			return saveVersionRow(database, input);
		},
	};
}

/**
 * Writes a new protocol's starting text as the server's own update, in the caller's transaction (the
 * protocol row and its text are created together). The update is attributed to the system.
 */
export async function seedDocument(
	tx: Transaction,
	protocolId: string,
	text: string,
): Promise<number> {
	const doc = new Y.Doc();
	(doc.get(SOURCE_TEXT) as Y.Node).insert(0, text);
	const update = Y.encodeStateAsUpdate(doc);
	const [row] = await tx
		.insert(documentUpdate)
		.values({ protocolId, update, userId: null, actorKind: "system" })
		.returning({ id: documentUpdate.id });
	// A one-row insert with RETURNING always returns that row.
	const updateId = row!.id;
	await recordAttribution(tx, {
		protocolId,
		updateId,
		userId: null,
		actor: "system",
		update,
	});
	return updateId;
}
