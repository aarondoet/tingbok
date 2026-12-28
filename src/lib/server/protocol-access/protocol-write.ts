/*
 * The write path of a plugin's change to a protocol's text (`ctx.protocols.edit`, `editFrontMatter`,
 * `editBlocks` and `appendToItem`). The actor is checked with the policy (`core:protocol.edit`), a frozen
 * protocol is refused, the text is read under the shared append lock, the caller's change runs on it, and the
 * minimal difference is appended with its author, so history and attribution name the user who acted. The audit
 * entry names the plugin. These writes of one protocol run one after
 * another on every instance: two that read the same text would each insert the same line.
 */
import * as Y from "@y/y";
import { sql } from "drizzle-orm";
import { NestingRefusedError } from "#lib/syntax/nesting.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { raise } from "../errors.ts";
import type { Actor, PermissionId, ProtocolRef } from "../permissions/types.ts";
import type { Policy } from "../permissions/policy.ts";
import { auditProtocolEdited } from "../audit/core.ts";
import { AgendaLocked, type UpdateAuthor } from "../collab/store.ts";
import { pluginAuditActor } from "./plugin-actor.ts";
import { lockProtocolShared, readDocument, SOURCE_TEXT } from "./document.ts";
import type { AppendIn } from "./history.ts";
import type { ProtocolAccessDeps } from "./access.ts";

export type ProtocolWriteDeps = ProtocolAccessDeps & {
	registry(): SyntaxRegistry;
	appendIn: AppendIn;
	/** The plugin that writes; the audit log names it. */
	pluginId: string;
	/** Called after a changed write commits, so the open rooms of this instance send it to their editors. */
	afterCommit(protocolId: string): void;
};

/** A protocol whose text is frozen: publishing or published. */
export function frozen(status: string): boolean {
	return status === "publishing" || status === "published";
}

/** What a write checks beyond the right to edit. */
export type ProtocolWriteOptions = {
	/** The change sees the whole text, so it needs the right to read internal parts. */
	readsInternal?: boolean;
	/** The change may touch the agenda, so a locked one holds everybody without the right to override it. */
	agenda?: boolean;
};

/** The typed error of a refusal the change or the store made. */
function refusalOf(caught: unknown): unknown {
	try {
		if (caught instanceof AgendaLocked) raise("agenda-locked");
		if (caught instanceof NestingRefusedError) raise("nesting-refused");
	} catch (typed) {
		return typed;
	}
	return caught;
}

/**
 * The protocol, when this actor may change its text now: a user or the system with every permission in `needed`,
 * and a protocol that is not frozen. Anything else ends with the typed error of its reason.
 */
export async function requireWritable(
	deps: Pick<ProtocolWriteDeps, "loadPolicy">,
	database: Pick<ProtocolWriteDeps["database"], "query">,
	protocolId: string,
	actor: Actor,
	needed: readonly PermissionId[] = ["core:protocol.edit"],
): Promise<{ ref: ProtocolRef; policy: Policy }> {
	if (actor.kind === "anonymous") raise("unauthenticated");
	// An update names a user as its author, and a key belongs to none.
	if (actor.kind === "token") raise("forbidden");
	const policy = await deps.loadPolicy();
	const row = await database.query.protocol.findFirst({
		where: { id: protocolId },
	});
	if (!row) raise("protocol-not-found");
	const ref: ProtocolRef = {
		kind: "protocol",
		id: row.id,
		typeId: row.typeId,
		published: frozen(row.status),
	};
	if (!needed.every((permission) => policy.can(actor, permission, ref))) {
		raise("forbidden");
	}
	if (frozen(row.status)) raise("protocol-frozen");
	return { ref, policy };
}

/**
 * Applies a plugin's change to the text of a protocol as one write. `apply` runs the structured edit on
 * the Yjs text and returns nothing; a change that leaves the text as it was writes nothing.
 */
export async function writeProtocol(
	deps: ProtocolWriteDeps,
	protocolId: string,
	actor: Actor,
	apply: (text: Y.Node, registry: SyntaxRegistry) => void,
	{ readsInternal = false, agenda = false }: ProtocolWriteOptions = {},
): Promise<{ changed: boolean }> {
	const author: UpdateAuthor =
		actor.kind === "user"
			? { kind: "user", userId: actor.id }
			: { kind: "system" };
	const needed: PermissionId[] = [
		"core:protocol.edit",
		...(readsInternal ? (["core:protocol.read-internal"] as const) : []),
	];
	const write = deps.database.transaction(async (tx) => {
		const { ref, policy } = await requireWritable(
			deps,
			tx,
			protocolId,
			actor,
			needed,
		);
		// Taken before the append lock: a holder of that one never waits for this one.
		// raw-sql: an advisory lock of the transaction, which the query builder cannot take.
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`protocol-write:${protocolId}`}, 0))`,
		);
		await lockProtocolShared(tx, protocolId);
		const { doc } = await readDocument(tx, protocolId);
		const text = doc.get(SOURCE_TEXT) as Y.Node;
		const source = text.toString();
		const before = Y.encodeStateVector(doc);
		apply(text, deps.registry());
		if (text.toString() === source) {
			return { changed: false };
		}
		await deps.appendIn(
			tx,
			protocolId,
			Y.encodeStateAsUpdate(doc, before),
			author,
			!agenda
				? undefined
				: policy.can(actor, "core:protocol.agenda.override", ref)
					? "audit"
					: "enforce",
		);
		// Last, because the entry holds the audit log's lock until the commit.
		await auditProtocolEdited(tx, {
			actor: pluginAuditActor(deps.pluginId, actor),
			protocolId,
		});
		return { changed: true };
	});
	const result = await write.catch((caught: unknown) => {
		throw refusalOf(caught);
	});
	if (result.changed) deps.afterCommit(protocolId);
	return result;
}
