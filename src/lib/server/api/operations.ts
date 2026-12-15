/*
 * The core operations of the REST API under `/api/v1`. One definition per operation gives its route,
 * its input and output schemas, its permission and its handler. The router runs them and the OpenAPI
 * document is built from them, so the document cannot drift from the code.
 *
 * Every read goes through the permission policy or through the protocol module's `readProtocolText`,
 * the only path to document text (see `.claude/rules/confidentiality.md`).
 */
import * as v from "valibot";
import type { GenericSchema } from "valibot";
import type { DirectoryEntry } from "@tingbok/plugin-sdk";
import { filterCondition } from "../permissions/filter.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor, PermissionId } from "../permissions/types.ts";
import { PROTOCOL_STATUSES } from "../db/schema/protocol.ts";
import {
	attributionOf,
	listVersions,
	readProtocolText,
	type ProtocolAccessDeps,
} from "../protocol-access/index.ts";
import { protocolRefOf } from "../protocol-access/access.ts";
import { listAttachments } from "../attachments/index.ts";
import { protocolLintOptions } from "../protocols/lint-options.ts";
import { CORE_REGISTRY } from "#lib/editor/bridge/schema.ts";
import { messageText } from "#lib/editor/source/messages.ts";
import { lintRoot } from "#lib/syntax/lint.ts";
import { parse } from "#lib/syntax/parse.ts";
import { dateTextOf, listProtocols } from "../protocols/list.ts";
import { listFiltersOf } from "../protocols/filters.ts";
import { vPlainDate } from "#lib/time/valibot.ts";
import { Temporal } from "#lib/time/temporal.ts";

/** A UUID, as every id of the API is. */
export const UUID =
	/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** What an operation's handler gets: the caller, the policy and the protocol module's dependencies. */
export type OperationContext = {
	actor: Actor;
	policy: Policy;
	deps: ProtocolAccessDeps;
	/** The language of the request, for messages the answer carries. */
	locale: string;
	/** The people directory, loaded on demand. */
	directory: () => Promise<readonly DirectoryEntry[]>;
};

/**
 * One operation. `run` returns the body (or `undefined` when the resource does not exist or the caller
 * may not see it). A `text` operation answers its body as `text/markdown`.
 */
export type ApiOperation = {
	method: "GET";
	/** The path below `/api/v1`, with `{name}` for each parameter. */
	path: string;
	/** The OpenAPI tag: the resource the operation belongs to. */
	tag: string;
	summary: string;
	/** The permission the caller needs (the scope of a key). */
	permission: PermissionId;
	/** The schema of the path parameters and of the query string (objects). */
	params: GenericSchema;
	query: GenericSchema;
	/** The schema of the body of a JSON answer. Omitted for `text` operations. */
	response?: GenericSchema;
	text?: true;
	run(
		input: { params: Record<string, string>; query: Record<string, unknown> },
		ctx: OperationContext,
	): Promise<unknown>;
};

const id = v.pipe(v.string(), v.regex(UUID, "A UUID"));
const idParams = v.object({ id });
const noQuery = v.object({});

const ErrorBody = v.object({
	code: v.string(),
	message: v.optional(v.string()),
});
const MeetingTypeItem = v.object({
	id: v.string(),
	name: v.string(),
	shortName: v.string(),
});
const ProtocolItem = v.object({
	id: v.string(),
	slug: v.string(),
	status: v.picklist(PROTOCOL_STATUSES),
	typeName: v.string(),
	typeShortName: v.string(),
	hasInternal: v.boolean(),
	/** `YYYY-MM-DD`, or `YYYY-MM-DD HH:mm` when the start is known. */
	date: v.string(),
});
const HistoryItem = v.object({
	id: v.string(),
	kind: v.picklist(["auto", "named", "publish"]),
	label: v.nullable(v.string()),
	/** ISO 8601 instant. */
	createdAt: v.string(),
	createdBy: v.nullable(v.object({ id: v.string(), name: v.string() })),
	restoredFromId: v.nullable(v.string()),
});
const AttributionItem = v.object({
	text: v.string(),
	author: v.object({
		kind: v.picklist(["user", "system", "unknown"]),
		userId: v.nullable(v.string()),
	}),
	/** ISO 8601 instant, or null for text that predates attribution. */
	at: v.nullable(v.string()),
});

/** The error answer every operation may give. */
export const ERROR_SCHEMA = ErrorBody;
/** The shared schema of a listed protocol. */
export const PROTOCOL_SCHEMA = ProtocolItem;

const pageOf = (raw: string | undefined): number =>
	raw === undefined ? 1 : Number(raw);

const protocolQuery = v.object({
	type: v.optional(v.pipe(v.string(), v.regex(UUID, "A UUID"))),
	status: v.optional(v.picklist(PROTOCOL_STATUSES)),
	from: v.optional(vPlainDate()),
	to: v.optional(vPlainDate()),
	page: v.optional(v.pipe(v.string(), v.regex(/^[1-9]\d*$/, "A page number"))),
});

const versionQuery = v.object({
	version: v.optional(v.picklist(["public", "internal"])),
});

/** The protocol list (`core:protocol.read`, filtered per caller). */
const listMeetingTypes: ApiOperation = {
	method: "GET",
	path: "/meeting-types",
	tag: "meeting-types",
	summary: "List the meeting types the caller may read",
	permission: "core:meeting-type.read",
	params: v.object({}),
	query: noQuery,
	response: v.object({ items: v.array(MeetingTypeItem) }),
	async run(_input, ctx) {
		const types = await ctx.deps.database.query.meetingType.findMany({
			columns: { id: true, name: true, shortName: true },
			where: {
				RAW: (table) =>
					filterCondition(
						ctx.policy.filter(ctx.actor, "core:meeting-type.read"),
						{ typeId: table.id },
					),
			},
			orderBy: (table, { asc }) => asc(table.name),
		});
		return { items: types };
	},
};

const listProtocolsOp: ApiOperation = {
	method: "GET",
	path: "/protocols",
	tag: "protocols",
	summary: "List the protocols the caller may read",
	permission: "core:protocol.read",
	params: v.object({}),
	query: protocolQuery,
	response: v.object({
		items: v.array(ProtocolItem),
		page: v.number(),
		pages: v.number(),
		total: v.number(),
	}),
	async run(input, ctx) {
		const query = input.query as Record<
			string,
			string | Temporal.PlainDate | undefined
		>;
		const params = new URLSearchParams();
		if (typeof query.type === "string") params.set("type", query.type);
		if (typeof query.status === "string") params.set("status", query.status);
		if (query.from) params.set("from", String(query.from));
		if (query.to) params.set("to", String(query.to));
		params.set("page", String(pageOf(query.page as string | undefined)));
		const filters = listFiltersOf(params);
		const list = await listProtocols(
			ctx.deps.database,
			ctx.policy.filter(ctx.actor, "core:protocol.read"),
			filters,
		);
		return {
			items: list.rows,
			page: filters.page,
			pages: list.pages,
			total: list.total,
		};
	},
};

/** One protocol's metadata: `core:protocol.read` on the protocol, else the protocol counts as missing. */
const getProtocol: ApiOperation = {
	method: "GET",
	path: "/protocols/{id}",
	tag: "protocols",
	summary: "Read one protocol's metadata",
	permission: "core:protocol.read",
	params: idParams,
	query: noQuery,
	response: ProtocolItem,
	async run(input, ctx) {
		const ref = await protocolRefOf(ctx.deps.database, input.params.id!);
		if (!ref || !ctx.policy.can(ctx.actor, "core:protocol.read", ref)) {
			return undefined;
		}
		// The policy has just read this row through the same reference, so the query finds it.
		const row = (await ctx.deps.database.query.protocol.findFirst({
			columns: {
				id: true,
				slug: true,
				status: true,
				startsAtLocal: true,
				dateOnly: true,
				hasInternal: true,
			},
			with: { type: { columns: { name: true, shortName: true } } },
			where: { id: ref.id },
		}))!;
		return {
			id: row.id,
			slug: row.slug,
			status: row.status,
			typeName: row.type.name,
			typeShortName: row.type.shortName,
			hasInternal: row.hasInternal,
			date: dateTextOf(row),
		};
	},
};

/** The protocol's text: the public version by default, the internal one for readers allowed it (403 otherwise). */
const getMarkdown: ApiOperation = {
	method: "GET",
	path: "/protocols/{id}/markdown",
	tag: "protocols",
	summary: "Read the protocol's text as Markdown",
	permission: "core:protocol.read",
	params: idParams,
	query: versionQuery,
	text: true,
	async run(input, ctx) {
		const version =
			(input.query.version as "public" | "internal" | undefined) ?? "public";
		return readProtocolText(ctx.deps, input.params.id!, ctx.actor, { version });
	},
};

/** The versions of a protocol, newest first (`core:history.read`, and the text is internal). */
const listHistory: ApiOperation = {
	method: "GET",
	path: "/protocols/{id}/history",
	tag: "protocols",
	summary: "List the protocol's saved versions, newest first",
	permission: "core:history.read",
	params: idParams,
	query: noQuery,
	response: v.object({ items: v.array(HistoryItem) }),
	async run(input, ctx) {
		const versions = await listVersions(ctx.deps, input.params.id!, ctx.actor);
		if (!versions) return undefined;
		return {
			items: versions.map((version) => ({
				id: version.id,
				kind: version.kind,
				label: version.label,
				createdAt: version.createdAt.toString(),
				createdBy: version.createdBy
					? { id: version.createdBy.id, name: version.createdBy.name }
					: null,
				restoredFromId: version.restoredFromId,
			})),
		};
	},
};

/** Who wrote each piece of the current text (`core:history.read`, and the text is internal). */
const getAttribution: ApiOperation = {
	method: "GET",
	path: "/protocols/{id}/attribution",
	tag: "protocols",
	summary: "Read who wrote each piece of the protocol's current text",
	permission: "core:history.read",
	params: idParams,
	query: noQuery,
	response: v.object({ items: v.array(AttributionItem) }),
	async run(input, ctx) {
		const segments = await attributionOf(ctx.deps, input.params.id!, ctx.actor);
		if (!segments) return undefined;
		return {
			items: segments.map((segment) => ({
				text: segment.text,
				author: {
					kind: segment.author.kind,
					userId: segment.author.kind === "user" ? segment.author.userId : null,
				},
				at: segment.at ? segment.at.toString() : null,
			})),
		};
	},
};

/**
 * The rules that read the people directory. The directory is internal data, so the diagnostics of the
 * public version leave these rules out (a reader could learn a person's archived status from them).
 */
export const DIRECTORY_RULES: ReadonlySet<string> = new Set([
	"core/unresolved-mention",
	"core/archived-reference",
]);

const DiagnosticItem = v.object({
	ruleId: v.string(),
	level: v.picklist(["info", "warn", "error", "critical"]),
	/** The message key, and the message in the requester's language. */
	key: v.string(),
	message: v.string(),
	location: v.object({
		startLine: v.number(),
		endLine: v.number(),
		offsets: v.object({ start: v.number(), end: v.number() }),
	}),
	/** Whether a suppression ignores the diagnostic; it is listed either way. */
	suppressed: v.boolean(),
	scope: v.nullable(v.picklist(["instance", "agenda-item", "node", "block"])),
	reason: v.nullable(v.string()),
});

/**
 * The protocol's diagnostics after the suppression pass, computed from the text of the version asked for:
 * the public version for readers of the public text, the internal one (403 without internal read). Never stored.
 */
const getDiagnostics: ApiOperation = {
	method: "GET",
	path: "/protocols/{id}/diagnostics",
	tag: "protocols",
	summary:
		"List the protocol's diagnostics (warnings and errors), with whether each is ignored",
	permission: "core:protocol.read",
	params: idParams,
	query: versionQuery,
	response: v.object({ items: v.array(DiagnosticItem) }),
	async run(input, ctx) {
		const id = input.params.id!;
		const version =
			(input.query.version as "public" | "internal" | undefined) ?? "public";
		// The text comes through the reader: a missing or unreadable protocol is undefined, and the internal
		// version is refused (403) to a reader without internal read.
		const text = await readProtocolText(ctx.deps, id, ctx.actor, { version });
		if (text === undefined) return undefined;
		const internal = version === "internal";
		const options = await protocolLintOptions(ctx.deps.database, id, {
			locale: ctx.locale,
			directory: internal ? await ctx.directory() : [],
			attachments: await listAttachments(ctx.deps.database, id, { internal }),
		});
		const messageContext = {
			locale: ctx.locale,
			timeZone: options.context.timeZone,
		};
		return {
			items: lintRoot(parse(text, CORE_REGISTRY.parseOptions), text, options)
				.filter(
					(diagnostic) => internal || !DIRECTORY_RULES.has(diagnostic.ruleId),
				)
				.map((diagnostic) => ({
					ruleId: diagnostic.ruleId,
					level: diagnostic.level,
					key: diagnostic.message.key,
					message: messageText(
						diagnostic.message.key,
						messageContext,
						diagnostic.message.inputs,
					),
					location: {
						startLine: diagnostic.anchor.startLine,
						endLine: diagnostic.anchor.endLine,
						offsets: {
							start: diagnostic.anchor.offsets.start,
							end: diagnostic.anchor.offsets.end,
						},
					},
					suppressed: diagnostic.suppression !== undefined,
					scope: diagnostic.suppression?.scope ?? null,
					reason: diagnostic.suppression?.reason ?? null,
				})),
		};
	},
};

/** Every core operation, in the order the document lists them. */
export const CORE_OPERATIONS: readonly ApiOperation[] = [
	listMeetingTypes,
	listProtocolsOp,
	getProtocol,
	getMarkdown,
	listHistory,
	getAttribution,
	getDiagnostics,
];
