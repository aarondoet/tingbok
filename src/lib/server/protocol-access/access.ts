/**
 * Access to protocol text. `readProtocolText` is the only function that returns
 * document text to a caller other than the collaboration room. It returns the public version unless
 * the actor may read internal parts, and an explicit request for the internal version without
 * `core:protocol.read-internal` is a 403, never a silent downgrade. The same policy decides the
 * plugin reader (`ctx.protocols`, for whoever the plugin acts for) and the plugin access check
 * (`ctx.access.canReadInternal`). The policy is the only code that looks at groups.
 */
import { agendaOf } from "#lib/syntax/agenda.ts";
import type {
	AccessChecker,
	ProtocolReader,
	ProtocolSummary,
	SyntaxRoot,
} from "@tingbok/plugin-sdk";
import type { CurrentGroups } from "../auth/groups.ts";
import type { BlameSegment } from "../collab/attribution.ts";
import type { SameDate } from "#lib/syntax/lint.ts";
import { blame } from "../collab/attribution.ts";
import {
	and,
	asc,
	desc,
	eq,
	gt,
	inArray,
	isNotNull,
	type SQL,
	sql,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { meetingType, protocol } from "../db/schema/index.ts";
import { raise } from "../errors.ts";
import type { Policy } from "../permissions/policy.ts";
import { filterCondition } from "../permissions/filter.ts";
import type {
	Actor,
	PermissionId,
	ProtocolRef,
	TypeFilter,
} from "../permissions/types.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { redactInternal } from "#lib/syntax/access.ts";
import { typeSummaryOf } from "../meeting-types/readable.ts";
import type { CreatePlannedInput } from "../protocols/create.ts";
import { currentSource, loadDocument, SOURCE_TEXT } from "./document.ts";

/** What the functions here need: the database, the policy and the users' group snapshots. */
export type ProtocolAccessDeps = {
	database: Database;
	loadPolicy(): Promise<Policy>;
	groups: { current(userId: string): Promise<CurrentGroups> };
};

/** The version of the text a caller asks for; without one, the internal version when the actor may read it. */
export type TextVersion = "public" | "internal";

/** What the plugin reader needs as well: who the plugin's code acts for now (ADR 0081). */
export type ProtocolReaderDeps = ProtocolAccessDeps & { actor(): Actor };

/** A protocol row as the access functions read it (all its columns). */
type ProtocolRow = NonNullable<
	Awaited<ReturnType<Database["query"]["protocol"]["findFirst"]>>
>;

/** A protocol whose text is frozen: publishing or published (the published columns are written then). */
function isFrozen(status: ProtocolRow["status"]): boolean {
	return status === "publishing" || status === "published";
}

function refOf(row: ProtocolRow): ProtocolRef {
	return {
		kind: "protocol",
		id: row.id,
		typeId: row.typeId,
		published: isFrozen(row.status),
	};
}

/**
 * A protocol's reference for the permission policy, or `undefined` when there is no such protocol. A
 * protocol action checks its permission against this reference (see `callAction`).
 */
export async function protocolRefOf(
	database: Database,
	protocolId: string,
): Promise<ProtocolRef | undefined> {
	const row = await protocolRow(database, protocolId);
	return row === undefined ? undefined : refOf(row);
}

async function protocolRow(
	database: Database,
	protocolId: string,
): Promise<ProtocolRow | undefined> {
	return database.query.protocol.findFirst({ where: { id: protocolId } });
}

/** The internal text: the frozen copy once frozen, the current document otherwise. */
async function internalText(
	database: Database,
	row: ProtocolRow,
): Promise<string> {
	if (isFrozen(row.status) && row.publishedMarkdown !== null) {
		return row.publishedMarkdown;
	}
	return currentSource(database, row.id);
}

/** The public text: the frozen public copy once frozen, otherwise the internal text with its parts redacted. */
async function publicText(
	database: Database,
	row: ProtocolRow,
): Promise<string> {
	if (isFrozen(row.status) && row.publishedMarkdownPublic !== null) {
		return row.publishedMarkdownPublic;
	}
	return redactInternal(await internalText(database, row));
}

/**
 * The text of a protocol for an actor. Without `version`, an actor who may read internal parts gets
 * the internal version and everyone else the public one. `version: "public"` always gives the public
 * version. `version: "internal"` needs `core:protocol.read-internal` and is a 403 otherwise.
 * Resolves with `undefined` for a missing protocol or one the actor may not read at all.
 */
export async function readProtocolText(
	deps: ProtocolAccessDeps,
	protocolId: string,
	actor: Actor,
	options: { version?: TextVersion } = {},
): Promise<string | undefined> {
	const row = await protocolRow(deps.database, protocolId);
	if (!row) return undefined;
	const policy = await deps.loadPolicy();
	const ref = refOf(row);
	const internal = policy.can(actor, "core:protocol.read-internal", ref);
	if (options.version === "internal" && !internal) raise("forbidden");
	if (!policy.can(actor, "core:protocol.read", ref)) return undefined;
	const wantInternal =
		options.version === "internal" ||
		(options.version === undefined && internal);
	return wantInternal
		? internalText(deps.database, row)
		: publicText(deps.database, row);
}

/**
 * Who wrote each piece of the protocol's current text, for history and attribution. It
 * exposes the full text, so it needs `core:protocol.read-internal` (a 403 otherwise). Resolves with
 * `undefined` for a missing protocol.
 */
export async function attributionOf(
	deps: ProtocolAccessDeps,
	protocolId: string,
	actor: Actor,
): Promise<BlameSegment[] | undefined> {
	const row = await protocolRow(deps.database, protocolId);
	if (!row) return undefined;
	const policy = await deps.loadPolicy();
	if (!policy.can(actor, "core:protocol.read-internal", refOf(row))) {
		raise("forbidden");
	}
	return blame(
		{
			database: deps.database,
			load: (id) => loadDocument(deps.database, id),
		},
		protocolId,
		SOURCE_TEXT,
	);
}

/**
 * Maps the actor a plugin passes in to a policy actor. Only users with a current group snapshot and
 * anonymous visitors are accepted; tokens, the system actor and anything unknown are refused, so a
 * plugin can never obtain internal read by naming an actor kind it does not hold.
 */
async function policyActor(
	deps: ProtocolAccessDeps,
	actor: { kind: string; id?: string },
): Promise<Actor | undefined> {
	if (actor.kind === "anonymous") return { kind: "anonymous" };
	if (actor.kind !== "user" || actor.id === undefined) return undefined;
	const current = await deps.groups.current(actor.id);
	if (current.kind === "ended") return undefined;
	return { kind: "user", id: actor.id, groups: current.groups };
}

/** Whether a plugin's actor may read internal parts of a protocol (`ctx.access.canReadInternal`). */
export async function canReadInternal(
	deps: ProtocolAccessDeps,
	actor: { kind: string; id?: string },
	protocolId: string,
): Promise<boolean> {
	const row = await protocolRow(deps.database, protocolId);
	if (!row) return false;
	const who = await policyActor(deps, actor);
	if (!who) return false;
	const policy = await deps.loadPolicy();
	return policy.can(who, "core:protocol.read-internal", refOf(row));
}

/**
 * The dates of the other protocols of the same type that the actor may read, as the front matter writes them
 * (`YYYY-MM-DD`, or `YYYY-MM-DD HH:mm` for a protocol with a time). The date-ambiguity rule compares a protocol's
 * date with these: a protocol the actor cannot read is left out, so the rule reveals nothing about it.
 */
export async function sameDateProtocols(
	database: Database,
	policy: Policy,
	actor: Actor,
	protocolId: string,
): Promise<SameDate[]> {
	const self = await protocolRow(database, protocolId);
	if (!self) return [];
	const others = await database.query.protocol.findMany({
		where: { typeId: self.typeId },
	});
	return others
		.filter(
			(row) =>
				row.id !== protocolId &&
				policy.can(actor, "core:protocol.read", refOf(row)),
		)
		.map((row) => {
			const at = dateOf(row);
			const date =
				"hour" in at
					? at.toString({ smallestUnit: "minute" }).replace("T", " ")
					: at.toString();
			return { protocolId: row.id, date };
		});
}

/** Whether an actor may read the protocol at all; false for a protocol that does not exist. */
export async function canRead(
	deps: ProtocolAccessDeps,
	actor: { kind: string; id?: string },
	protocolId: string,
): Promise<boolean> {
	const row = await protocolRow(deps.database, protocolId);
	if (!row) return false;
	const who = await policyActor(deps, actor);
	if (!who) return false;
	const policy = await deps.loadPolicy();
	return policy.can(who, "core:protocol.read", refOf(row));
}

/** Whether a plugin's actor holds the edit permission on a protocol (`ctx.access.canEdit`). */
export async function canEdit(
	deps: ProtocolAccessDeps,
	actor: { kind: string; id?: string },
	protocolId: string,
): Promise<boolean> {
	const row = await protocolRow(deps.database, protocolId);
	if (!row) return false;
	const who = await policyActor(deps, actor);
	if (!who) return false;
	const policy = await deps.loadPolicy();
	return policy.can(who, "core:protocol.edit", refOf(row));
}

/** The access checks of plugins (`ctx.access`) over the protocol's policy. */
export function accessChecker(deps: ProtocolAccessDeps): AccessChecker {
	return {
		canRead: (actor, protocolId) => canRead(deps, actor, protocolId),
		canReadInternal: (actor, protocolId) =>
			canReadInternal(deps, actor, protocolId),
		canEdit: (actor, protocolId) => canEdit(deps, actor, protocolId),
	};
}

/** The date of a protocol: its start in the front matter, else the date in its slug (planned protocols). */
export function dateOf(
	row: Pick<ProtocolRow, "slug" | "startsAtLocal" | "dateOnly">,
): Temporal.PlainDate | Temporal.PlainDateTime {
	if (row.startsAtLocal) {
		return row.dateOnly ? row.startsAtLocal.toPlainDate() : row.startsAtLocal;
	}
	// The slug ends with the date and an optional collision number (the database checks the form).
	const match = /-(\d{4}-\d{2}-\d{2})(?:-\d+)?$/.exec(row.slug);
	return Temporal.PlainDate.from(match![1]!);
}

/** The columns a summary is built from (`find` selects them, `get` reads the whole row). */
type SummaryRow = Pick<
	ProtocolRow,
	| "id"
	| "slug"
	| "typeId"
	| "status"
	| "hasInternal"
	| "publishedAt"
	| "draftedAt"
	| "startsAtLocal"
	| "dateOnly"
>;

/** The protocols one `find` page returns, at most. */
const FIND_MAX_LIMIT = 200;

/** The date in a slug: `-<YYYY-MM-DD>` before an optional collision number (see `dateOf`). */
const SLUG_DATE = "-(\\d{4}-\\d{2}-\\d{2})(?:-\\d+)?$";

/** A `find` cursor: the date and id of the last protocol of a page. Plugins pass it back unchanged. */
function cursorOf(row: SummaryRow): string {
	return `${dateOf(row).toString().slice(0, 10)}|${row.id}`;
}

/** The cursor of a page ordered by the publish time, which every row of such a page has. */
function publishCursorOf(row: SummaryRow): string {
	return `${row.publishedAt!.toString()}|${row.id}`;
}

const DATE_CURSOR = /^(\d{4}-\d{2}-\d{2})\|([0-9a-f-]{36})$/;
const PUBLISH_CURSOR =
	/^(\d{4}-\d{2}-\d{2}T[\d:]{8}(?:\.\d+)?Z)\|([0-9a-f-]{36})$/;

function parseCursor(cursor: string, form: RegExp): { at: string; id: string } {
	const match = form.exec(cursor);
	if (!match) throw new RangeError("invalid protocol cursor");
	return { at: match[1]!, id: match[2]! };
}

function summaryOf(row: SummaryRow): ProtocolSummary {
	return {
		id: row.id,
		slug: row.slug,
		typeId: row.typeId,
		date: dateOf(row),
		status: row.status,
		hasInternal: row.hasInternal,
		publishedAt: row.publishedAt ?? undefined,
		draftedAt: row.draftedAt ?? undefined,
	};
}

type FindInput = Parameters<ProtocolReader["find"]>[0];

/** The protocols a list shows: those `policy.can` lets the actor read, decided by the database so that pages stay full. */
function readableProtocols(filter: TypeFilter): SQL {
	return filterCondition(filter, {
		typeId: protocol.typeId,
		published: inArray(protocol.status, ["publishing", "published"]),
	});
}

/**
 * The summaries of the protocols that match (`find` in the SDK): ordered by listed date then id, or by the last
 * publish, newest first. The listed date is the start or, for a planned protocol without one, the date in its slug:
 * the same rule as `dateOf`, in SQL.
 */
async function findProtocols(
	database: Database,
	readable: TypeFilter,
	{
		typeId,
		status,
		dateFrom,
		dateTo,
		publicOnly = false,
		order = "date",
		after,
		limit,
	}: FindInput,
): ReturnType<ProtocolReader["find"]> {
	if (!Number.isInteger(limit) || limit < 1 || limit > FIND_MAX_LIMIT) {
		throw new RangeError(`limit must be 1 to ${FIND_MAX_LIMIT}`);
	}
	// raw-sql: the listed date (the start's date, else the slug's date) is an expression; db.query orders by columns only.
	const listed = sql`COALESCE(${protocol.startsAtLocal}::date, substring(${protocol.slug} from ${SLUG_DATE}::text)::date)`;
	const conditions: SQL[] = [readableProtocols(readable)];
	if (typeId !== undefined) conditions.push(eq(protocol.typeId, typeId));
	if (status !== undefined) conditions.push(eq(protocol.status, status));
	if (dateFrom !== undefined) {
		// raw-sql: the listed-date expression, compared with a bound date.
		conditions.push(sql`${listed} >= ${dateFrom.toString()}::date`);
	}
	if (dateTo !== undefined) {
		// raw-sql: the listed-date expression, compared with a bound date.
		conditions.push(sql`${listed} <= ${dateTo.toString()}::date`);
	}
	const byPublish = order === "published";
	if (publicOnly) {
		conditions.push(
			eq(protocol.status, "published"),
			inArray(
				protocol.typeId,
				database
					.select({ id: meetingType.id })
					.from(meetingType)
					.where(eq(meetingType.anonymousRead, true)),
			),
		);
	}
	if (byPublish) conditions.push(isNotNull(protocol.publishedAt));
	if (after !== undefined) {
		const { at, id } = parseCursor(
			after,
			byPublish ? PUBLISH_CURSOR : DATE_CURSOR,
		);
		conditions.push(
			byPublish
				? // raw-sql: a keyset cursor over the row (publish time, id), which db.query cannot express.
					sql`(${protocol.publishedAt}, ${protocol.id}) < (${at}::timestamptz, ${id}::uuid)`
				: // raw-sql: a keyset cursor over the row (listed date, id), which db.query cannot express.
					sql`(${listed}, ${protocol.id}) > (${at}::date, ${id}::uuid)`,
		);
	}
	// One more row than the page size tells whether there is a next page.
	const rows: SummaryRow[] = await database
		.select({
			id: protocol.id,
			slug: protocol.slug,
			typeId: protocol.typeId,
			status: protocol.status,
			hasInternal: protocol.hasInternal,
			publishedAt: protocol.publishedAt,
			draftedAt: protocol.draftedAt,
			startsAtLocal: protocol.startsAtLocal,
			dateOnly: protocol.dateOnly,
		})
		.from(protocol)
		.where(and(...conditions))
		.orderBy(
			...(byPublish
				? [desc(protocol.publishedAt), desc(protocol.id)]
				: [listed, asc(protocol.id)]),
		)
		.limit(limit + 1);
	const page = rows.slice(0, limit);
	return {
		protocols: page.map((row) => summaryOf(row)),
		...(rows.length > limit
			? { next: (byPublish ? publishCursorOf : cursorOf)(page[limit - 1]!) }
			: {}),
	};
}

/** The option objects of the plugin reader's writes and export (`ctx.protocols`). */
type FrontMatterInput = Parameters<ProtocolReader["editFrontMatter"]>[0];
type BlocksInput = Parameters<ProtocolReader["editBlocks"]>[0];
type PdfInput = Parameters<ProtocolReader["exportPdf"]>[0];

/**
 * The protocol reader of plugins (`ctx.protocols`). It answers for whoever the plugin's code acts for: a
 * protocol, a type or a part that actor may not read is left out as if it did not exist, and only an explicit
 * `version: "internal"` without the permission is a 403. At system level it reads everything, so a plugin
 * that shows such a text to somebody keeps the `access` flag and filters.
 */
export function protocolReader(
	deps: ProtocolReaderDeps,
	/** Parses the text of a protocol into the tree plugins read (the core parser with the live registry). */
	parseTree: (text: string) => SyntaxRoot,
	/** The front-matter write (`front-matter-write.ts`): the checks and the structured edit. */
	writeFrontMatter: (
		protocolId: string,
		key: string,
		change: FrontMatterInput["change"],
		actor: FrontMatterInput["actor"],
	) => Promise<{ changed: boolean }>,
	/** The write of a plugin's own blocks (`block-write.ts`), bound to the plugin. */
	writeBlocks: (
		protocolId: string,
		lang: string,
		change: BlocksInput["change"],
		actor: BlocksInput["actor"],
	) => Promise<{ changed: boolean }>,
	/** The PDF of a protocol for an actor (`pdf/plugin-export.ts`). */
	renderPdf: (
		protocolId: string,
		options: { version?: PdfInput["version"]; blockRef?: PdfInput["blockRef"] },
		actor: PdfInput["actor"],
	) => ReturnType<ProtocolReader["exportPdf"]>,
	/** Planned protocols for plugins (`protocols/planned.ts`): creation and the planned-only deletion. */
	planned: {
		create: (
			input: CreatePlannedInput,
		) => Promise<{ protocolId: string; created: boolean }>;
		remove: (protocolId: string) => Promise<{ deleted: boolean }>;
	},
	/** The append to an agenda item (`append.ts`): the checks and the structured edit. */
	appendToItem: ProtocolReader["appendToItem"],
	/** A stored export of the plugin's own kinds (`pdf/plugin-export.ts`), bound to the plugin. */
	readStoredExport: ProtocolReader["readStoredExport"],
): ProtocolReader {
	const { database } = deps;
	/** The protocol, when the actor may read it. */
	const readable = async (protocolId: string) => {
		const row = await protocolRow(database, protocolId);
		if (!row) return undefined;
		const actor = deps.actor();
		// Not asked of the policy: its copy of the access lists may not know a new meeting type yet.
		if (actor.kind === "system") return { row, internal: true };
		const policy = await deps.loadPolicy();
		const may = (permission: PermissionId) =>
			policy.can(actor, permission, refOf(row));
		return may("core:protocol.read")
			? { row, internal: may("core:protocol.read-internal") }
			: undefined;
	};
	const readableFilter = async () =>
		(await deps.loadPolicy()).filter(deps.actor(), "core:protocol.read");
	return {
		async get(protocolId) {
			const found = await readable(protocolId);
			return found && summaryOf(found.row);
		},
		readText(protocolId, options) {
			return readProtocolText(deps, protocolId, deps.actor(), options);
		},
		editFrontMatter: ({ protocolId, key, change, actor }) =>
			writeFrontMatter(protocolId, key, change, actor),
		editBlocks: ({ protocolId, lang, change, actor }) =>
			writeBlocks(protocolId, lang, change, actor),
		readStoredExport,
		exportPdf: ({ protocolId, version, blockRef, actor }) =>
			renderPdf(protocolId, { version, blockRef }, actor),
		async readTree(protocolId, options) {
			const text = await readProtocolText(
				deps,
				protocolId,
				deps.actor(),
				options,
			);
			return text === undefined ? undefined : parseTree(text);
		},
		async readAgenda(protocolId) {
			const text = await readProtocolText(deps, protocolId, deps.actor());
			if (text === undefined) return undefined;
			return agendaOf(parseTree(text) as never).map(
				({ position, anchor, title, internal }) => ({
					position,
					anchor,
					title,
					internal,
				}),
			);
		},
		appendToItem: (input) => appendToItem(input),
		async listAttachments(protocolId) {
			const found = await readable(protocolId);
			if (!found) return [];
			return database.query.protocolAttachment.findMany({
				columns: { id: true, name: true, access: true },
				where: { protocolId, ...(found.internal ? {} : { access: "public" }) },
				orderBy: { name: "asc" },
			});
		},
		async getType(typeId) {
			const row = await database.query.meetingType.findFirst({
				columns: {
					id: true,
					name: true,
					shortName: true,
					anonymousRead: true,
					recurrence: true,
				},
				where: { id: typeId },
			});
			if (!row) return undefined;
			const actor = deps.actor();
			// The type of a public page is public with it.
			const visible =
				actor.kind === "system" ||
				row.anonymousRead ||
				(await deps.loadPolicy()).can(actor, "core:meeting-type.read", {
					kind: "type",
					id: typeId,
				});
			return visible ? typeSummaryOf(row) : undefined;
		},
		createPlanned: (input) =>
			planned.create({
				...input,
				frontMatter: input.frontMatter ?? {},
				agenda: input.agenda ?? [],
			}),
		deletePlanned: (protocolId) => planned.remove(protocolId),
		async listIds({ after, limit }) {
			const rows = await database
				.select({ id: protocol.id })
				.from(protocol)
				.where(
					and(
						readableProtocols(await readableFilter()),
						after === undefined ? undefined : gt(protocol.id, after),
					),
				)
				.orderBy(asc(protocol.id))
				.limit(limit);
			return rows.map((row) => row.id);
		},
		find: async (options) =>
			findProtocols(database, await readableFilter(), options),
	};
}
