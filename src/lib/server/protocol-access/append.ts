/*
 * An API write that adds text to the end of an agenda item (`POST /api/v1/protocols/{id}/agenda/{anchor}/append`,
 * SPEC §10.7). The text goes through the collaboration write path as an `api` update, attributed to the
 * API key that sent it (never to a user). The actor is a system key, checked with the policy
 * (`core:protocol.edit`); a frozen protocol is refused.
 *
 * The item is found by its public anchor in the protocol's current text. The appended Markdown must not
 * change the agenda outline: a body that adds a level-2 heading, or closes or opens a fence across the
 * next item, is refused, so the appended text can never add, remove or move an agenda item (and so never
 * trips the agenda lock).
 */
import * as Y from "@y/y";
import type { ProtocolReader } from "@tingbok/plugin-sdk";
import { agendaOf, type AgendaRow } from "#lib/syntax/agenda.ts";
import { parse } from "#lib/syntax/parse.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { raise } from "../errors.ts";
import type { Database, Transaction } from "../db/client.ts";
import type { Actor, ProtocolRef } from "../permissions/types.ts";
import type { Policy } from "../permissions/policy.ts";
import {
	readDocument,
	lockProtocolExclusive,
	SOURCE_TEXT,
} from "./document.ts";
import type { AppendIn } from "./history.ts";
import { type ProtocolWriteDeps, writeProtocol } from "./protocol-write.ts";

/** The longest text one append may add, in characters. */
export const APPEND_MAX_LENGTH = 20000;

export type AgendaAppendDeps = {
	database: Database;
	loadPolicy(): Promise<Policy>;
	registry(): SyntaxRegistry;
	appendIn: AppendIn;
	/** Called after the append commits, so the open rooms of this instance send it to their editors. */
	afterCommit(protocolId: string): void;
};

/** The part of an agenda row that a change of the outline must keep (the anchor is what names an item). */
function outlineOf(rows: readonly AgendaRow[]): string {
	return JSON.stringify(
		rows.map((row) => [row.anchor, row.title, row.internal, row.internalTitle]),
	);
}

/**
 * The text an append inserts at `offset` of `source`: a blank line between the item's text and the new
 * text when there is none yet, and a blank line before the next item (or one newline at the end).
 */
function insertionAt(
	source: string,
	offset: number,
	body: string,
	nextItem: boolean,
): string {
	const before = source.slice(0, offset);
	const prefix = before.endsWith("\n\n")
		? ""
		: before.endsWith("\n")
			? "\n"
			: "\n\n";
	return `${prefix}${body}${nextItem ? "\n\n" : "\n"}`;
}

/** The body as it is appended, or `invalid-input` for an empty or too long one. */
function appendBody(markdown: string): string {
	const body = markdown.replace(/^\n+/, "").trimEnd();
	if (body === "" || body.length > APPEND_MAX_LENGTH) raise("invalid-input");
	return body;
}

/**
 * Where and what to insert so that `body` ends the item with the anchor. Raises `agenda-item-not-found`, and
 * `append-changes-agenda` when the text would change the outline.
 */
function appendingTo(
	source: string,
	anchor: string,
	body: string,
	registry: SyntaxRegistry,
): { offset: number; insertion: string } {
	const tree = parse(source, registry.parseOptions);
	const rows = agendaOf(tree);
	const item = rows.find((candidate) => candidate.anchor === anchor);
	if (!item) raise("agenda-item-not-found");

	// The next level-2 heading ends the item (agenda items are top-level level-2 headings).
	const headings = tree.children.filter(
		(node) => node.type === "heading" && node.depth === 2,
	);
	const next = headings[item.position + 1];
	const offset = next ? (next.position?.start.offset as number) : source.length;
	const insertion = insertionAt(source, offset, body, next !== undefined);
	const changed = source.slice(0, offset) + insertion + source.slice(offset);
	if (
		outlineOf(agendaOf(parse(changed, registry.parseOptions))) !==
		outlineOf(rows)
	) {
		raise("append-changes-agenda");
	}
	return { offset, insertion };
}

/**
 * A plugin's append (`ctx.protocols.appendToItem`): the same insertion as the API's, through the plugins'
 * write path, which checks the user and names them as the author.
 */
export async function appendToItem(
	deps: ProtocolWriteDeps,
	{
		protocolId,
		anchor,
		markdown,
	}: Parameters<ProtocolReader["appendToItem"]>[0],
	actor: Actor,
): Promise<{ changed: boolean }> {
	const body = appendBody(markdown);
	return writeProtocol(deps, protocolId, actor, (text, registry) => {
		const { offset, insertion } = appendingTo(
			text.toString(),
			anchor,
			body,
			registry,
		);
		text.insert(offset, insertion);
	});
}

/**
 * Appends Markdown to the end of an agenda item, as an `api` update of the protocol. Resolves with the
 * item's anchor. Typed errors: `protocol-not-found` (also for a key that may not read the protocol),
 * `forbidden` (the key may read it but not edit it), `protocol-frozen`, `agenda-item-not-found`,
 * `append-changes-agenda` (the text would change the outline) and `invalid-input` (empty text).
 */
export async function appendToAgendaItem(
	deps: AgendaAppendDeps,
	input: { protocolId: string; anchor: string; markdown: string; actor: Actor },
): Promise<{ anchor: string }> {
	const { actor } = input;
	if (actor.kind !== "token") raise("unauthenticated");
	const body = appendBody(input.markdown);

	const result = await deps.database.transaction((tx: Transaction) =>
		appendInTransaction(deps, tx, {
			protocolId: input.protocolId,
			anchor: input.anchor,
			body,
			actor,
		}),
	);
	deps.afterCommit(input.protocolId);
	return result;
}

/**
 * The append itself, in the caller's transaction. The protocol's exclusive lock comes first, so the
 * status (a publish freezes the text under that lock), the permission and the text are all read on one
 * state of the log.
 */
async function appendInTransaction(
	deps: AgendaAppendDeps,
	tx: Transaction,
	change: {
		protocolId: string;
		anchor: string;
		body: string;
		actor: Extract<Actor, { kind: "token" }>;
	},
): Promise<{ anchor: string }> {
	const { protocolId, anchor, body, actor } = change;
	await lockProtocolExclusive(tx, protocolId);
	const row = await tx.query.protocol.findFirst({
		columns: { id: true, typeId: true, status: true },
		where: { id: protocolId },
	});
	if (!row) raise("protocol-not-found");
	const ref: ProtocolRef = {
		kind: "protocol",
		id: row.id,
		typeId: row.typeId,
		published: row.status === "publishing" || row.status === "published",
	};
	const policy = await deps.loadPolicy();
	if (!policy.can(actor, "core:protocol.edit", ref)) {
		raise(
			policy.can(actor, "core:protocol.read", ref)
				? "forbidden"
				: "protocol-not-found",
		);
	}
	if (ref.published) raise("protocol-frozen");

	const { doc } = await readDocument(tx, protocolId);
	const text = doc.get(SOURCE_TEXT) as Y.Node;
	const { offset, insertion } = appendingTo(
		text.toString(),
		anchor,
		body,
		deps.registry(),
	);

	const before = Y.encodeStateVector(doc);
	text.insert(offset, insertion);
	await deps.appendIn(tx, protocolId, Y.encodeStateAsUpdate(doc, before), {
		kind: "api",
		keyId: actor.id,
	});
	return { anchor };
}
