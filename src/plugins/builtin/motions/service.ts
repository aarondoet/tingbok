/*
 * The projection of `builtin:motions`: a protocol's occurrences, references and the motions they add up to,
 * kept in the plugin's own tables. A motion decided outside of a protocol counts as one more occurrence. Every change of one protocol is one transaction under one advisory lock, so
 * two instances that reconcile at once never mix their rows, and it reports what changed for the events.
 */
import type { AgendaEntry, PluginDb } from "@tingbok/plugin-sdk";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { MotionStatus } from "./block.ts";
import { effectiveCategory } from "./category.ts";
import {
	type MotionValues,
	occurrencesOf,
	type ProtocolMotions,
	stateOf,
} from "./model.ts";
import {
	motion,
	MOTION_SEQUENCE,
	motionAppearance,
	motionIssued,
	motionOccurrence,
	motionOutside,
	motionProtocol,
} from "./schema.ts";
import { comparePlaces, type StoredOccurrence } from "./view.ts";

export type MotionRow = typeof motion.$inferSelect;
export type ProtocolRow = typeof motionProtocol.$inferSelect;
export type AppearanceRow = typeof motionAppearance.$inferSelect;

/** An appearance with the facts of its protocol. */
export interface AppearanceEntry extends AppearanceRow {
	startsAt: string;
	typeId: string;
	draft: boolean;
}

/** Everything stored about one motion. */
export interface Stored {
	motion: MotionRow;
	/** With whether their protocol, or the one that records them, is unpublished, as `draft`. */
	occurrences: (StoredOccurrence & { draft: boolean })[];
	appearances: AppearanceEntry[];
}

/** What one change did to the motions. */
export interface Changes {
	/** The motions that got a status, or another one. */
	decided: { motionId: string; status: MotionStatus }[];
	deleted: string[];
	/** Every motion whose projection differs, created and deleted ones included. */
	changed: string[];
}

/** Emits the events of a change, in its transaction. */
export type EmitChanges = (tx: PluginDb, changes: Changes) => Promise<void>;

/** The default category of a meeting type, when it has one. */
export type DefaultCategoryOf = (typeId: string) => Promise<string | undefined>;

/** What every change of the projection needs beside the database. */
export interface Projection {
	db: PluginDb;
	defaultCategoryOf: DefaultCategoryOf;
	emit: EmitChanges;
}

/** One lock for the whole projection: reconciles are rare, and a motion's state spans protocols. */
async function lock(tx: PluginDb): Promise<void> {
	// raw-sql: an advisory lock of the transaction, which the query builder cannot take.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtext('builtin:motions/projection'))`,
	);
}

/** The next motion ID, recorded so that the lint knows it before the projection holds it. */
export async function issueId(
	db: PluginDb,
	protocolId: string | null,
): Promise<string> {
	// raw-sql: `nextval` of the plugin's own sequence; the query builder has no sequence call.
	const rows = (await db.execute(
		sql`SELECT nextval(${MOTION_SEQUENCE}::regclass) AS n`,
	)) as unknown as { n: string }[];
	const id = `M-${Number(rows[0]!.n)}`;
	await db.insert(motionIssued).values({ id, protocolId });
	return id;
}

/** The IDs the plugin has issued: the only IDs a text may refer to. */
export async function issuedIds(db: PluginDb): Promise<Set<string>> {
	const rows = await db.select({ id: motionIssued.id }).from(motionIssued);
	return new Set(rows.map((row) => row.id));
}

/** Every ID given out or projected. */
export async function knownIds(db: PluginDb): Promise<string[]> {
	const issued = await db.select({ id: motionIssued.id }).from(motionIssued);
	const motions = await db.select({ id: motion.id }).from(motion);
	return [...new Set([...issued, ...motions].map((row) => row.id))];
}

/** The values an occurrence row, or a motion decided outside, writes. */
function valuesOf(
	row: Pick<
		typeof motionOccurrence.$inferSelect,
		| "status"
		| "rationale"
		| "votes"
		| "category"
		| "proposers"
		| "tags"
		| "body"
	>,
): MotionValues {
	const entries = Object.entries({
		status: row.status,
		rationale: row.rationale,
		votes: row.votes,
		category: row.category,
		proposers: row.proposers,
		tags: row.tags,
		body: row.body,
	}).filter(([, value]) => value !== null);
	return Object.fromEntries(entries) as MotionValues;
}

/**
 * The occurrences of the named motions with the facts of their protocols, and their decisions outside of one,
 * unsorted. A decision outside is an internal draft until the protocol that records it is published.
 */
async function occurrenceRows(
	db: PluginDb,
	ids: readonly string[],
): Promise<(StoredOccurrence & { motionId: string; draft: boolean })[]> {
	const rows = await db
		.select()
		.from(motionOccurrence)
		.innerJoin(
			motionProtocol,
			eq(motionProtocol.protocolId, motionOccurrence.protocolId),
		)
		.where(inArray(motionOccurrence.motionId, [...ids]));
	const outside = await db
		.select({ row: motionOutside, draft: motionProtocol.draft })
		.from(motionOutside)
		.leftJoin(
			motionProtocol,
			eq(motionProtocol.protocolId, motionOutside.recordedIn),
		)
		.where(inArray(motionOutside.motionId, [...ids]));
	return [
		...rows.map(({ motion_occurrence: row, motion_protocol: protocol }) => ({
			motionId: row.motionId,
			protocolId: row.protocolId,
			position: row.position,
			access: row.access,
			startsAt: protocol.startsAt,
			typeId: protocol.typeId,
			draft: protocol.draft,
			values: valuesOf(row),
		})),
		...outside.map(({ row, draft }) => ({
			motionId: row.motionId,
			protocolId: null,
			position: 0,
			access: draft === false ? "public" : "internal",
			startsAt: row.decidedAt,
			typeId: row.typeId,
			draft: draft !== false,
			recordedIn: row.recordedIn,
			values: valuesOf(row),
		})),
	];
}

/** The motions with the given IDs and everything about them; all motions without IDs. */
export async function load(
	db: PluginDb,
	ids?: readonly string[],
): Promise<Map<string, Stored>> {
	if (ids?.length === 0) return new Map();
	const motions = await db
		.select()
		.from(motion)
		.where(ids === undefined ? undefined : inArray(motion.id, [...ids]))
		.orderBy(asc(motion.id));
	const found = motions.map((row) => row.id);
	if (found.length === 0) return new Map();
	const occurrences = await occurrenceRows(db, found);
	const appearances = await db
		.select()
		.from(motionAppearance)
		.innerJoin(
			motionProtocol,
			eq(motionProtocol.protocolId, motionAppearance.protocolId),
		)
		.where(inArray(motionAppearance.motionId, found));
	const result = new Map<string, Stored>(
		motions.map((row) => [
			row.id,
			{ motion: row, occurrences: [], appearances: [] },
		]),
	);
	for (const occurrence of occurrences) {
		result.get(occurrence.motionId)!.occurrences.push(occurrence);
	}
	for (const {
		motion_appearance: row,
		motion_protocol: protocol,
	} of appearances) {
		result.get(row.motionId)!.appearances.push({
			...row,
			startsAt: protocol.startsAt,
			typeId: protocol.typeId,
			draft: protocol.draft,
		});
	}
	for (const stored of result.values()) {
		stored.occurrences.sort(comparePlaces);
		stored.appearances.sort(comparePlaces);
	}
	return result;
}

/** The IDs of the motions a protocol holds, references or records. */
async function idsOf(tx: PluginDb, protocolId: string): Promise<string[]> {
	const rows = await tx
		.select({ id: motionAppearance.motionId })
		.from(motionAppearance)
		.where(eq(motionAppearance.protocolId, protocolId));
	const recorded = await tx
		.select({ id: motionOutside.motionId })
		.from(motionOutside)
		.where(eq(motionOutside.recordedIn, protocolId));
	return [...rows, ...recorded].map((row) => row.id);
}

/**
 * Writes a motion's row from its occurrences. A motion without any occurrence is deleted, with its
 * appearances. Its owning type never changes; its origin is its earliest remaining occurrence.
 */
async function recompute(
	tx: PluginDb,
	id: string,
	defaultCategoryOf: DefaultCategoryOf,
): Promise<void> {
	const occurrences = (await occurrenceRows(tx, [id])).sort(comparePlaces);
	const first = occurrences[0];
	if (first === undefined) {
		await tx.delete(motion).where(eq(motion.id, id));
		await tx.delete(motionAppearance).where(eq(motionAppearance.motionId, id));
		return;
	}
	const latest = occurrences.at(-1)!;
	const state = stateOf(occurrences.map((occurrence) => occurrence.values));
	const current = {
		originProtocolId: first.protocolId,
		createdOn: first.startsAt.slice(0, 10),
		draft: first.draft,
		status: state.status ?? null,
		rationale: state.rationale ?? null,
		votes: state.votes ?? null,
		category: state.category ?? null,
		effectiveCategory:
			effectiveCategory(
				state.category,
				// The default is that of the votes in meetings.
				latest.protocolId === null
					? undefined
					: await defaultCategoryOf(latest.typeId),
			)?.key ?? null,
		categoryTypeId: latest.typeId,
		proposers: state.proposers,
		tags: state.tags,
		body: state.body,
	};
	await tx
		.insert(motion)
		.values({ id, typeId: first.typeId, ...current })
		.onConflictDoUpdate({ target: motion.id, set: current });
}

/** A motion's projection as one text, to tell whether it changed. */
const fingerprint = (stored: Stored | undefined) =>
	stored === undefined ? "" : JSON.stringify(stored);

/** The differences between two states of the named motions. */
function changesOf(
	ids: readonly string[],
	before: ReadonlyMap<string, Stored>,
	after: ReadonlyMap<string, Stored>,
): Changes {
	const changes: Changes = { decided: [], deleted: [], changed: [] };
	for (const id of ids) {
		const old = before.get(id);
		const now = after.get(id);
		if (fingerprint(old) === fingerprint(now)) continue;
		changes.changed.push(id);
		if (now === undefined) {
			changes.deleted.push(id);
			continue;
		}
		const status = now.motion.status;
		if (status !== null && status !== old?.motion.status) {
			changes.decided.push({ motionId: id, status: status as MotionStatus });
		}
	}
	return changes;
}

/**
 * Runs a change of the projection's rows, recomputes the motions it touches and emits what differs, all in one
 * transaction. `touched` names them, read under the lock.
 */
async function project(
	{ db, defaultCategoryOf, emit }: Projection,
	touched: (tx: PluginDb) => Promise<readonly string[]>,
	mutate: (tx: PluginDb) => Promise<void>,
): Promise<Changes> {
	return db.transaction(async (tx) => {
		await lock(tx);
		const ids = [...new Set(await touched(tx))];
		const before = await load(tx, ids);
		await mutate(tx);
		for (const id of ids) await recompute(tx, id, defaultCategoryOf);
		const changes = changesOf(ids, before, await load(tx, ids));
		if (changes.changed.length > 0) await emit(tx, changes);
		return changes;
	});
}

/** What a protocol's compile projects. */
export interface Reconcile {
	protocol: ProtocolRow;
	motions: ProtocolMotions;
	agenda: readonly AgendaEntry[];
}

/** Replaces a protocol's occurrences and references with those of its text. */
export async function reconcile(
	projection: Projection,
	{ protocol, motions, agenda }: Reconcile,
): Promise<Changes> {
	const { protocolId } = protocol;
	const incoming = motions.appearances.map((entry) => entry.motionId);
	return project(
		projection,
		async (tx) => [...(await idsOf(tx, protocolId)), ...incoming],
		async (tx) => {
			await tx
				.delete(motionOccurrence)
				.where(eq(motionOccurrence.protocolId, protocolId));
			await tx
				.delete(motionAppearance)
				.where(eq(motionAppearance.protocolId, protocolId));
			await tx.insert(motionProtocol).values(protocol).onConflictDoUpdate({
				target: motionProtocol.protocolId,
				set: protocol,
			});
			if (motions.appearances.length > 0) {
				await tx.insert(motionAppearance).values(
					motions.appearances.map((entry) => ({
						protocolId,
						position: entry.position,
						motionId: entry.motionId,
						kind: entry.kind,
						agendaAnchor: agenda[entry.agendaIndex]?.anchor ?? null,
						agendaTitle: agenda[entry.agendaIndex]?.title ?? null,
						access: entry.access,
					})),
				);
			}
			const occurrences = occurrencesOf(motions);
			if (occurrences.length > 0) {
				await tx.insert(motionOccurrence).values(
					occurrences.map((entry) => ({
						protocolId,
						position: entry.position,
						motionId: entry.motionId,
						access: entry.access,
						...entry.values,
					})),
				);
			}
		},
	);
}

/** A motion that was decided outside of a protocol, as it is stored. */
export type OutsideRow = Omit<
	typeof motionOutside.$inferInsert,
	"motionId" | "recordedIn"
>;

/** Creates a motion that was decided outside of a protocol. The same key again gives the same motion, unchanged. */
export async function createOutside(
	projection: Projection,
	row: OutsideRow,
): Promise<string> {
	let motionId = "";
	await project(
		projection,
		async (tx) => {
			const [known] = await tx
				.select({ motionId: motionOutside.motionId })
				.from(motionOutside)
				.where(
					and(
						eq(motionOutside.pluginId, row.pluginId),
						eq(motionOutside.key, row.key),
					),
				);
			motionId = known?.motionId ?? (await issueId(tx, null));
			return [motionId];
		},
		async (tx) => {
			await tx
				.insert(motionOutside)
				.values({ ...row, motionId })
				.onConflictDoNothing({ target: motionOutside.motionId });
		},
	);
	return motionId;
}

/** Removes decisions made outside of a protocol: a motion that stands in no protocol is gone then. Answers which. */
export async function removeOutside(
	projection: Projection,
	motionIds: readonly string[],
): Promise<string[]> {
	let removed: string[] = [];
	await project(
		projection,
		async () => motionIds,
		async (tx) => {
			const rows = await tx
				.delete(motionOutside)
				.where(inArray(motionOutside.motionId, [...motionIds]))
				.returning({ motionId: motionOutside.motionId });
			removed = rows.map((row) => row.motionId);
		},
	);
	return removed;
}

/** Names the protocol that records a motion decided outside, or none. False when the plugin made no such motion. */
export async function recordOutside(
	projection: Projection,
	{
		pluginId,
		motionId,
		protocolId,
	}: { pluginId: string; motionId: string; protocolId: string | null },
): Promise<boolean> {
	let found = false;
	await project(
		projection,
		async () => [motionId],
		async (tx) => {
			const rows = await tx
				.update(motionOutside)
				.set({ recordedIn: protocolId })
				.where(
					and(
						eq(motionOutside.motionId, motionId),
						eq(motionOutside.pluginId, pluginId),
					),
				)
				.returning({ motionId: motionOutside.motionId });
			found = rows.length > 0;
		},
	);
	return found;
}

/** Removes a protocol from the projection, as a compile of an empty text does, and forgets the protocol. */
export async function removeProtocol(
	projection: Projection,
	protocolId: string,
): Promise<Changes> {
	return project(
		projection,
		(tx) => idsOf(tx, protocolId),
		async (tx) => {
			await tx
				.delete(motionOccurrence)
				.where(eq(motionOccurrence.protocolId, protocolId));
			await tx
				.delete(motionAppearance)
				.where(eq(motionAppearance.protocolId, protocolId));
			await tx
				.update(motionOutside)
				.set({ recordedIn: null })
				.where(eq(motionOutside.recordedIn, protocolId));
			await tx
				.delete(motionProtocol)
				.where(eq(motionProtocol.protocolId, protocolId));
		},
	);
}

/** Changes what the projection knows of a protocol (its status, date or type), if it holds it. */
export async function updateProtocol(
	projection: Projection,
	protocolId: string,
	patch: Partial<Omit<ProtocolRow, "protocolId">>,
): Promise<Changes> {
	return project(
		projection,
		(tx) => idsOf(tx, protocolId),
		async (tx) => {
			await tx
				.update(motionProtocol)
				.set(patch)
				.where(eq(motionProtocol.protocolId, protocolId));
		},
	);
}

/** Recomputes the motions whose default category is that of a type, after its settings changed. */
export async function applyTypeDefault(
	projection: Projection,
	typeId: string,
): Promise<Changes> {
	return project(
		projection,
		async (tx) =>
			(
				await tx
					.select({ id: motion.id })
					.from(motion)
					.where(eq(motion.categoryTypeId, typeId))
			).map((row) => row.id),
		async () => {},
	);
}
