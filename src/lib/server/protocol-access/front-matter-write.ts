/*
 * A plugin's write of one front-matter key (`ctx.protocols.editFrontMatter`). It is the same path a
 * structured edit of the editors takes: the protocol's text is read under the shared append lock, the
 * edit runs on the parsed tree through `applyStructuredEdit`, and the minimal difference is appended with
 * its author, so history and attribution name the user who acted. The actor is checked with the policy
 * (`core:protocol.edit`) with its groups as the session has them now; frozen protocols are refused.
 */
import * as Y from "@y/y";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
	applyStructuredEdit,
	markRewritten,
	type Edit,
	SYSTEM_ORIGIN,
} from "#lib/syntax/edit.ts";
import { frontMatterEdit } from "#lib/syntax/frontmatter-edit.ts";
import { parse } from "#lib/syntax/parse.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { raise } from "../errors.ts";
import type { Database } from "../db/client.ts";
import type { Actor, ProtocolRef } from "../permissions/types.ts";
import type { Policy } from "../permissions/policy.ts";
import type { CurrentGroups } from "../auth/groups.ts";
import type { UpdateAuthor } from "../collab/store.ts";
import { lockProtocolShared, readDocument, SOURCE_TEXT } from "./document.ts";
import type { AppendIn } from "./history.ts";

/**
 * Who asks for the write: a user (checked with their groups) or the system. Tokens are refused: an update
 * names a user as its author, and a token has no user of its own here. Anonymous callers are refused.
 */
export type FrontMatterActor = {
	kind: "user" | "token" | "system" | "anonymous";
	id?: string;
};

/** The new value of a key from its current one; `undefined` removes the key. */
export type FrontMatterChange = (current: unknown) => unknown;

export type FrontMatterWriteDeps = {
	database: Database;
	loadPolicy(): Promise<Policy>;
	groups: { current(userId: string): Promise<CurrentGroups> };
	registry(): SyntaxRegistry;
	appendIn: AppendIn;
	/** Called after a changed write commits, so the open rooms of this instance send it to their editors. */
	afterCommit(protocolId: string): void;
};

/** A protocol whose text is frozen: publishing or published. */
function frozen(status: string): boolean {
	return status === "publishing" || status === "published";
}

/** The current value of a key of the leading front matter, or `undefined` when it has none or is malformed. */
function currentValue(yamlSource: string | undefined, key: string): unknown {
	if (yamlSource === undefined) return undefined;
	try {
		return (parseYaml(yamlSource) as Record<string, unknown> | null)?.[key];
	} catch {
		return undefined;
	}
}

/**
 * The edit of one key: an existing front matter takes the structured write, and a protocol without one
 * gets a front matter holding just this key (never for a removal).
 */
function keyEdit(
	yamlSource: string | undefined,
	key: string,
	next: unknown,
): Edit {
	if (yamlSource !== undefined) {
		return frontMatterEdit(0, yamlSource, key, next);
	}
	// A protocol without front matter has no current value, so `next` is set here (an unchanged value returns earlier).
	return (tree) => {
		const node = { type: "yaml", value: stringifyYaml({ [key]: next }) };
		tree.children.unshift(node as never);
		markRewritten([node]);
	};
}

/**
 * Changes one key of a protocol's front matter. Returns whether the text changed; an unchanged value
 * writes nothing. Throws the typed errors of the protocol (not found, forbidden, frozen).
 */
export async function editFrontMatter(
	deps: FrontMatterWriteDeps,
	protocolId: string,
	key: string,
	change: FrontMatterChange,
	actor: FrontMatterActor,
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
	const policy = await deps.loadPolicy();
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

		await lockProtocolShared(tx, protocolId);
		const { doc } = await readDocument(tx, protocolId);
		const text = doc.get(SOURCE_TEXT) as Y.Node;
		const source = text.toString();
		const registry = deps.registry();
		const first = parse(source, registry.parseOptions).children[0] as
			{ type: string; value?: string } | undefined;
		const yamlSource = first?.type === "yaml" ? first.value : undefined;
		const current = currentValue(yamlSource, key);
		const next = change(current);
		if (JSON.stringify(next) === JSON.stringify(current)) {
			return { changed: false };
		}

		const before = Y.encodeStateVector(doc);
		applyStructuredEdit(
			text,
			keyEdit(yamlSource, key, next),
			SYSTEM_ORIGIN,
			registry,
		);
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

/**
 * The write as the plugin reader takes it: the same dependencies, with this instance's syntax registry,
 * the collaboration append and the refresh of this instance's open rooms after a commit.
 */
export function frontMatterWriter(
	deps: Omit<FrontMatterWriteDeps, "registry" | "appendIn" | "afterCommit">,
	registry: () => SyntaxRegistry,
	appendIn: AppendIn,
	afterCommit: (protocolId: string) => void,
): (
	protocolId: string,
	key: string,
	change: FrontMatterChange,
	actor: FrontMatterActor,
) => Promise<{ changed: boolean }> {
	return (protocolId, key, change, actor) =>
		editFrontMatter(
			{ ...deps, registry, appendIn, afterCommit },
			protocolId,
			key,
			change,
			actor,
		);
}
