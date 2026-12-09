/**
 * The persistence of a protocol's collaboration log (SPEC §6.4, ADR 0007). It holds no state of its
 * own: every answer comes from PostgreSQL, so any instance can serve any protocol (§3.5).
 *
 * - `append` writes one update, its attribution (through `recordAttribution`, which P5-4 implements)
 *   and the bus message in one transaction. It resolves only after the commit, so the caller
 *   acknowledges the client after it.
 * - `load` rebuilds a document from the compacted state and the newer updates in one REPEATABLE READ
 *   transaction, so a compaction running meanwhile cannot tear the read.
 * - `readSince` is the catch-up read. It returns the updates above a watermark minus an overlap, or
 *   asks for a reload when compaction has merged updates the watermark still needs.
 */
import * as Y from "@y/y";
import { sql } from "drizzle-orm";
import type { Database, Transaction } from "../db/client.ts";
import {
	documentUpdate,
	documentVersion,
	DOCUMENT_UPDATE_ACTORS,
	DOCUMENT_VERSION_KINDS,
} from "../db/schema/index.ts";
import type { Bus } from "../bus/types.ts";
import type { Jobs } from "../jobs/types.ts";
import {
	CATCH_UP_OVERLAP,
	COMPACT_AFTER_UPDATES,
	COMPACT_JOB,
	protocolLockKey,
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
 * Records the attribution of an update in the transaction that appends it. P5-4 implements it; until
 * then the caller must supply one, so no update is stored without an answer about its author.
 */
export type RecordAttribution = (
	tx: Transaction,
	record: AttributionRecord,
) => Promise<void>;

export type LoadedDocument = {
	doc: Y.Doc;
	/** The last update id the document holds; 0 for a protocol with no log at all. */
	upToId: number;
};

export type CatchUpUpdate = { id: number; update: Uint8Array };

export type CatchUp =
	| { kind: "updates"; updates: CatchUpUpdate[] }
	/** Compaction has merged updates above the watermark: the caller reloads the document. */
	| { kind: "reload" };

export type VersionInput = {
	protocolId: string;
	upToId: number;
	kind: (typeof DOCUMENT_VERSION_KINDS)[number];
	label?: string;
	markdown: string;
	createdBy?: string;
};

export type CollabStoreDeps = {
	database: Database;
	bus: Pick<Bus, "publish">;
	jobs: Pick<Jobs, "enqueue">;
	recordAttribution: RecordAttribution;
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
	/** Rebuilds the document of a protocol from its compacted state and the newer updates. */
	load(protocolId: string): Promise<LoadedDocument>;
	/** The updates a room with `watermark` has not seen yet, with the overlap re-read. */
	readSince(protocolId: string, watermark: number): Promise<CatchUp>;
	/** Stores a version of the text, for history, diffs and restore. Resolves with its id. */
	saveVersion(input: VersionInput): Promise<string>;
};

/** The shared lock of an append: taken before the id is allocated, held until the commit. */
async function lockShared(tx: Transaction, protocolId: string): Promise<void> {
	// raw-sql: a per-protocol advisory lock; Drizzle has no helper for pg_advisory_xact_lock_shared.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${protocolLockKey(protocolId)}, 0))`,
	);
}

export function createCollabStore({
	database,
	bus,
	jobs,
	recordAttribution,
	compactAfter = COMPACT_AFTER_UPDATES,
}: CollabStoreDeps): CollabStore {
	return {
		async append(protocolId, update, author) {
			return database.transaction(async (tx) => {
				await lockShared(tx, protocolId);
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
			});
		},

		async load(protocolId) {
			return database.transaction(
				async (tx) => {
					const state = await tx.query.documentState.findFirst({
						where: { protocolId },
					});
					const updates = await tx.query.documentUpdate.findMany({
						where: { protocolId, id: { gt: state?.upToId ?? 0 } },
						orderBy: { id: "asc" },
					});
					const doc = new Y.Doc();
					if (state) Y.applyUpdate(doc, state.state);
					for (const row of updates) Y.applyUpdate(doc, row.update);
					return {
						doc,
						upToId: updates.at(-1)?.id ?? state?.upToId ?? 0,
					};
				},
				{ isolationLevel: "repeatable read" },
			);
		},

		async readSince(protocolId, watermark) {
			return database.transaction(
				async (tx) => {
					const state = await tx.query.documentState.findFirst({
						columns: { upToId: true },
						where: { protocolId },
					});
					// Updates up to the state are merged and gone from the log: a room behind them reloads.
					if (state && watermark < state.upToId) return { kind: "reload" };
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

		async saveVersion(input) {
			const [row] = await database
				.insert(documentVersion)
				.values({
					protocolId: input.protocolId,
					upToId: input.upToId,
					kind: input.kind,
					label: input.label ?? null,
					markdown: input.markdown,
					createdBy: input.createdBy ?? null,
				})
				.returning({ id: documentVersion.id });
			return row!.id;
		},
	};
}
