/*
 * The write path of a plugin's change to a protocol's text (`ctx.protocols.editFrontMatter` and
 * `ctx.protocols.editBlocks`). The actor is checked with the policy (`core:protocol.edit`) with its
 * groups as the session has them now, a frozen protocol is refused, the text is read under the shared
 * append lock, the caller's structured edit runs on it, and the minimal difference is appended with its
 * author, so history and attribution name the user who acted. These writes of one protocol run one after
 * another on every instance: two that read the same text would each insert the same line.
 */
import * as Y from "@y/y";
import { sql } from "drizzle-orm";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { raise } from "../errors.ts";
import type { Actor, ProtocolRef } from "../permissions/types.ts";
import type { Policy } from "../permissions/policy.ts";
import type { UpdateAuthor } from "../collab/store.ts";
import { lockProtocolShared, readDocument, SOURCE_TEXT } from "./document.ts";
import type { AppendIn } from "./history.ts";
import type { ProtocolAccessDeps } from "./access.ts";

/**
 * Who asks for the write: a user (checked with their groups) or the system. Tokens are refused: an update
 * names a user as its author, and a token has no user of its own here. Anonymous callers are refused.
 */
export type FrontMatterActor = {
	kind: "user" | "token" | "system" | "anonymous";
	id?: string;
};

export type ProtocolWriteDeps = ProtocolAccessDeps & {
	registry(): SyntaxRegistry;
	appendIn: AppendIn;
	/** Called after a changed write commits, so the open rooms of this instance send it to their editors. */
	afterCommit(protocolId: string): void;
};

/** A protocol whose text is frozen: publishing or published. */
export function frozen(status: string): boolean {
	return status === "publishing" || status === "published";
}

/**
 * Applies a plugin's change to the text of a protocol as one write. `apply` runs the structured edit on
 * the Yjs text and returns nothing; a change that leaves the text as it was writes nothing.
 */
export async function writeProtocol(
	deps: ProtocolWriteDeps,
	protocolId: string,
	actor: FrontMatterActor,
	apply: (text: Y.Node, registry: SyntaxRegistry) => void,
): Promise<{ changed: boolean }> {
	if (actor.kind === "anonymous") raise("unauthenticated");
	if (actor.kind === "token") raise("forbidden");
	let author: UpdateAuthor = { kind: "system" };
	let policyActor: Actor = { kind: "system" };
	if (actor.kind === "user") {
		if (actor.id === undefined) raise("forbidden");
		const groups = await deps.groups.current(actor.id);
		if (groups.kind !== "groups") raise("forbidden");
		author = { kind: "user", userId: actor.id };
		policyActor = { kind: "user", id: actor.id, groups: groups.groups };
	}
	const policy: Policy = await deps.loadPolicy();
	const result = await deps.database.transaction(async (tx) => {
		const row = await tx.query.protocol.findFirst({
			where: { id: protocolId },
		});
		if (!row) raise("protocol-not-found");
		const ref: ProtocolRef = {
			kind: "protocol",
			id: row.id,
			typeId: row.typeId,
			published: frozen(row.status),
		};
		if (!policy.can(policyActor, "core:protocol.edit", ref)) raise("forbidden");
		if (frozen(row.status)) raise("protocol-frozen");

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
		);
		return { changed: true };
	});
	if (result.changed) deps.afterCommit(protocolId);
	return result;
}
