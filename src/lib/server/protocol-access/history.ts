/**
 * The history of a protocol (P5-11): its saved versions, the diff between any two, named versions
 * and restore. This module reads `document_version`, so it lives with the other text readers
 * (lint rule `tingbok/no-protocol-text-reads`). Every read needs `core:history.read` (a 403
 * otherwise): versions, diffs and authorship are internal. A missing protocol resolves with
 * `undefined`.
 *
 * Restore never rewrites history: it appends a new update that turns the current text into the old
 * one, in the caller's transaction with its audit entry, and saves a version that records the result.
 */
import * as Y from "@y/y";
import { diffLines } from "diff";
import {
	diffVersions,
	type DiffAuthor,
	type DiffSegment,
	type DiffSide,
} from "#lib/history/diff.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { auditVersionNamed, auditVersionRestored } from "../audit/core.ts";
import type { AuditActor, AuditRequest } from "../audit/log.ts";
import { blameOf, spansOf } from "../collab/attribution.ts";
import { isFrozen } from "../collab/access.ts";
import type { AgendaGuard, UpdateAuthor } from "../collab/store.ts";
import type { Transaction } from "../db/client.ts";
import type { VersionSpan } from "../db/schema/index.ts";
import { raise } from "../errors.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor, ProtocolRef } from "../permissions/types.ts";
import type { ProtocolAccessDeps } from "./access.ts";
import {
	lockProtocolShared,
	readDocument,
	saveVersion,
	SOURCE_TEXT,
	type Reader,
} from "./document.ts";

/** A person, as the history shows them. */
export type HistoryUser = { id: string; name: string };

/** One entry of the timeline. */
export type VersionSummary = {
	id: string;
	kind: "auto" | "named" | "publish";
	label: string | null;
	createdAt: Temporal.Instant;
	createdBy: HistoryUser | null;
	/** For a restore: the version whose text was restored; null once that version is gone. */
	restoredFromId: string | null;
};

/** The text of one side of a view or a diff: a saved version, or the current text. */
export type VersionContent = DiffSide & {
	/** Null for the current text. */
	version: VersionSummary | null;
};

/** What the diff of two versions shows, with the people named in it. */
export type VersionDiff = {
	from: VersionContent["version"];
	to: VersionContent["version"];
	segments: DiffSegment[];
	users: HistoryUser[];
};

/** The reference of the current text in a view or a diff. */
export const CURRENT = "current";

type ProtocolRow = NonNullable<
	Awaited<ReturnType<Reader["query"]["protocol"]["findFirst"]>>
>;

function refOf(row: ProtocolRow): ProtocolRef {
	return {
		kind: "protocol",
		id: row.id,
		typeId: row.typeId,
		published: row.status === "publishing" || row.status === "published",
	};
}

/** The protocol row, after checking that the actor may read its history. */
async function guarded(
	deps: ProtocolAccessDeps,
	protocolId: string,
	actor: Actor,
): Promise<ProtocolRow | undefined> {
	const row = await deps.database.query.protocol.findFirst({
		where: { id: protocolId },
	});
	if (!row) return undefined;
	const policy = await deps.loadPolicy();
	if (!policy.can(actor, "core:history.read", refOf(row))) raise("forbidden");
	return row;
}

/** The names of the users with these ids; a deleted user has none. */
async function namesOf(
	reader: Reader,
	ids: readonly string[],
): Promise<Map<string, HistoryUser>> {
	const unique = [...new Set(ids)];
	if (unique.length === 0) return new Map();
	const rows = await reader.query.user.findMany({
		columns: { id: true, name: true },
		where: { id: { in: unique } },
	});
	return new Map(rows.map((row) => [row.id, row]));
}

type VersionRow = NonNullable<
	Awaited<ReturnType<Reader["query"]["documentVersion"]["findFirst"]>>
>;

function summaryOf(
	row: Omit<VersionRow, "markdown" | "spans">,
	users: Map<string, HistoryUser>,
): VersionSummary {
	return {
		id: row.id,
		kind: row.kind,
		label: row.label,
		createdAt: row.createdAt,
		createdBy: users.get(row.createdBy ?? "") ?? null,
		restoredFromId: row.restoredFromId,
	};
}

/** The timeline of a protocol: its versions, newest first. */
export async function listVersions(
	deps: ProtocolAccessDeps,
	protocolId: string,
	actor: Actor,
): Promise<VersionSummary[] | undefined> {
	if (!(await guarded(deps, protocolId, actor))) return undefined;
	const rows = await deps.database.query.documentVersion.findMany({
		columns: { markdown: false, spans: false },
		where: { protocolId },
		orderBy: { createdAt: "desc", id: "desc" },
	});
	const users = await namesOf(
		deps.database,
		rows.flatMap((row) => (row.createdBy ? [row.createdBy] : [])),
	);
	return rows.map((row) => summaryOf(row, users));
}

/** The text and spans of the current document, with the last update id it holds. */
async function currentContent(
	reader: Reader,
	protocolId: string,
): Promise<{ markdown: string; spans: VersionSpan[]; upToId: number }> {
	const { doc, upToId } = await readDocument(reader, protocolId);
	const segments = await blameOf(reader, doc, protocolId, SOURCE_TEXT);
	return {
		markdown: segments.map((segment) => segment.text).join(""),
		spans: spansOf(segments),
		upToId,
	};
}

/** A version's content, or `undefined` for a version of another protocol or none at all. */
async function contentOf(
	deps: ProtocolAccessDeps,
	protocolId: string,
	ref: string,
): Promise<VersionContent | undefined> {
	if (ref === CURRENT) {
		const { markdown, spans } = await currentContent(deps.database, protocolId);
		return { markdown, spans, version: null };
	}
	const row = await deps.database.query.documentVersion.findFirst({
		where: { id: ref, protocolId },
	});
	if (!row) return undefined;
	const users = await namesOf(
		deps.database,
		row.createdBy ? [row.createdBy] : [],
	);
	return {
		markdown: row.markdown,
		spans: row.spans,
		version: summaryOf(row, users),
	};
}

/**
 * One version's text, read-only (`ref` is a version id, or `CURRENT`). Resolves with `undefined` for
 * a missing protocol or version.
 */
export async function readVersion(
	deps: ProtocolAccessDeps,
	protocolId: string,
	ref: string,
	actor: Actor,
): Promise<(VersionContent & { users: HistoryUser[] }) | undefined> {
	if (!(await guarded(deps, protocolId, actor))) return undefined;
	const content = await contentOf(deps, protocolId, ref);
	if (!content) return undefined;
	return { ...content, users: await spanUsers(deps.database, [content]) };
}

/** The people who wrote any span of these sides. */
async function spanUsers(
	reader: Reader,
	sides: readonly DiffSide[],
): Promise<HistoryUser[]> {
	const ids = sides.flatMap((side) =>
		(side.spans ?? []).flatMap((span) => (span.userId ? [span.userId] : [])),
	);
	return [...(await namesOf(reader, ids)).values()];
}

/** The diff from the older to the newer version, with authorship colours. */
export async function compareVersions(
	deps: ProtocolAccessDeps,
	protocolId: string,
	fromRef: string,
	toRef: string,
	actor: Actor,
): Promise<VersionDiff | undefined> {
	if (!(await guarded(deps, protocolId, actor))) return undefined;
	const from = await contentOf(deps, protocolId, fromRef);
	const to = await contentOf(deps, protocolId, toRef);
	if (!from || !to) return undefined;
	return {
		from: from.version,
		to: to.version,
		segments: diffVersions(from, to),
		users: await spanUsers(deps.database, [from, to]),
	};
}

export type { DiffAuthor, DiffSegment };

/**
 * Saves the current text, with its authorship, as a version. `restoredFromId` marks a restore.
 * Resolves with the new version's id.
 */
export async function saveCurrentVersion(
	writer: Reader,
	input: {
		protocolId: string;
		kind: "auto" | "named" | "publish";
		label?: string;
		createdBy?: string;
		restoredFromId?: string;
	},
): Promise<string> {
	const { markdown, spans, upToId } = await currentContent(
		writer,
		input.protocolId,
	);
	return saveVersion(writer, {
		protocolId: input.protocolId,
		upToId,
		markdown,
		spans,
		kind: input.kind,
		...(input.label === undefined ? {} : { label: input.label }),
		...(input.createdBy === undefined ? {} : { createdBy: input.createdBy }),
		...(input.restoredFromId === undefined
			? {}
			: { restoredFromId: input.restoredFromId }),
	});
}

/**
 * The automatic version job: saves the current text unless the newest version already holds it.
 * Idempotent, so a redelivered job writes nothing more. Resolves with whether a version was written.
 */
export async function saveAutoVersion(
	database: Reader,
	protocolId: string,
): Promise<boolean> {
	const newest = await database.query.documentVersion.findFirst({
		columns: { markdown: true },
		where: { protocolId },
		orderBy: { createdAt: "desc", id: "desc" },
	});
	const { markdown } = await currentContent(database, protocolId);
	if (newest?.markdown === markdown) return false;
	await saveCurrentVersion(database, { protocolId, kind: "auto" });
	return true;
}

/** The protocol row inside a writing transaction; a missing or frozen protocol is refused. */
async function writableProtocol(
	tx: Transaction,
	protocolId: string,
): Promise<ProtocolRow> {
	const row = await tx.query.protocol.findFirst({ where: { id: protocolId } });
	if (!row) raise("protocol-not-found");
	if (row.status === "publishing" || row.status === "published") {
		raise("protocol-read-only");
	}
	return row;
}

export type NameVersionChange = {
	protocolId: string;
	label: string;
	userId: string;
	actor: AuditActor;
	request?: AuditRequest;
};

/**
 * Saves the current text as a named version, with its audit entry, in the caller's transaction.
 * Resolves with the version's id.
 */
export async function nameVersion(
	tx: Transaction,
	change: NameVersionChange,
): Promise<string> {
	await writableProtocol(tx, change.protocolId);
	await lockProtocolShared(tx, change.protocolId);
	const versionId = await saveCurrentVersion(tx, {
		protocolId: change.protocolId,
		kind: "named",
		label: change.label,
		createdBy: change.userId,
	});
	await auditVersionNamed(tx, {
		actor: change.actor,
		protocolId: change.protocolId,
		versionId,
		label: change.label,
		...(change.request ? { request: change.request } : {}),
	});
	return versionId;
}

/**
 * The agenda check of a restore (SPEC §6.6): `audit` for a user who may override a locked agenda, so
 * that a change to its headings is recorded; `enforce` for everyone else.
 */
export async function agendaGuardOf(
	reader: Reader,
	actor: Actor,
	policy: Policy,
	protocolId: string,
): Promise<AgendaGuard> {
	const row = await reader.query.protocol.findFirst({
		columns: { id: true, typeId: true, status: true },
		where: { id: protocolId },
	});
	if (!row) raise("protocol-not-found");
	const ref: ProtocolRef = {
		kind: "protocol",
		id: row.id,
		typeId: row.typeId,
		published: isFrozen(row.status),
	};
	return policy.can(actor, "core:protocol.agenda.override", ref)
		? "audit"
		: "enforce";
}

/** Appends an update in the caller's transaction (the collaboration store's `appendIn`). */
export type AppendIn = (
	tx: Transaction,
	protocolId: string,
	update: Uint8Array,
	author: UpdateAuthor,
	guard?: AgendaGuard,
) => Promise<number>;

export type RestoreChange = {
	protocolId: string;
	versionId: string;
	userId: string;
	actor: AuditActor;
	/** The agenda check of the restore: `audit` for a user who may override a locked agenda. */
	agendaGuard: AgendaGuard;
	request?: AuditRequest;
};

export type Restored =
	/** The text already equals the version: nothing was written. */
	{ changed: false } | { changed: true; versionId: string };

/**
 * Turns the current text into the text of an earlier version with a new update, so every client in a
 * room sees it as an edit of the restoring user, and saves a version that records the result. The
 * update, its attribution, the version and the audit entry commit together. Only the lines that
 * differ are replaced, so the authorship of the rest stays.
 */
export async function restoreVersion(
	tx: Transaction,
	appendIn: AppendIn,
	change: RestoreChange,
): Promise<Restored> {
	await writableProtocol(tx, change.protocolId);
	const target = await tx.query.documentVersion.findFirst({
		columns: { markdown: true },
		where: { id: change.versionId, protocolId: change.protocolId },
	});
	if (!target) raise("version-not-found");
	await lockProtocolShared(tx, change.protocolId);
	const { doc } = await readDocument(tx, change.protocolId);
	const text = doc.get(SOURCE_TEXT) as Y.Node;
	const current = text.toString();
	if (current === target.markdown) return { changed: false };
	const before = Y.encodeStateVector(doc);
	doc.transact(() => {
		// Edits from the end, so the offsets of the earlier ones stay valid.
		const edits: { at: number; remove: number; insert: string }[] = [];
		let offset = 0;
		for (const part of diffLines(current, target.markdown)) {
			if (part.added) {
				edits.push({ at: offset, remove: 0, insert: part.value });
			} else if (part.removed) {
				edits.push({ at: offset, remove: part.value.length, insert: "" });
				offset += part.value.length;
			} else {
				offset += part.value.length;
			}
		}
		for (const edit of edits.reverse()) {
			if (edit.remove > 0) text.delete(edit.at, edit.remove);
			if (edit.insert) text.insert(edit.at, edit.insert);
		}
	});
	await appendIn(
		tx,
		change.protocolId,
		Y.encodeStateAsUpdate(doc, before),
		{ kind: "user", userId: change.userId },
		change.agendaGuard,
	);
	const versionId = await saveCurrentVersion(tx, {
		protocolId: change.protocolId,
		kind: "auto",
		createdBy: change.userId,
		restoredFromId: change.versionId,
	});
	await auditVersionRestored(tx, {
		actor: change.actor,
		protocolId: change.protocolId,
		restoredFromId: change.versionId,
		versionId,
		...(change.request ? { request: change.request } : {}),
	});
	return { changed: true, versionId };
}
