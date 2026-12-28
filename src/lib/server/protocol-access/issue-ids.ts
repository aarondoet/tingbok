/*
 * New IDs for the items of a protocol (`ctx.protocols.issueIds`), from the plugin that owns their namespace: the
 * same handler the compile asks for an item without an ID. For a plugin that brings in a text from elsewhere, whose
 * IDs name other items here.
 */
import type {
	Context,
	IdentityRequest,
	ProtocolReader,
} from "@tingbok/plugin-sdk";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { raise } from "../errors.ts";
import type { Actor } from "../permissions/types.ts";
import { type ProtocolWriteDeps, requireWritable } from "./protocol-write.ts";

export type IssueDeps = {
	/** The language and zone the owners are asked with, as for a compile. */
	context(): Promise<Context>;
	/** Runs the owner's handler, which acts for the system as in a compile. */
	asSystem<T>(fn: () => Promise<T>): Promise<T>;
};

/** The most IDs of one call. */
const MAX_COUNT = 1000;

/** The block type whose items have the IDs of a namespace, if any: an owner of task lines has one too. */
function ownerOf(registry: SyntaxRegistry, namespace: string) {
	for (const { contribution } of registry.registrations) {
		const { identity, lang } = contribution;
		if (
			identity?.namespace === namespace &&
			identity.attach === undefined &&
			lang !== undefined
		) {
			return { identity, lang };
		}
	}
	return undefined;
}

export async function issueIds(
	deps: ProtocolWriteDeps & IssueDeps,
	{ protocolId, namespace, count }: Parameters<ProtocolReader["issueIds"]>[0],
	actor: Actor,
): Promise<string[]> {
	if (!Number.isInteger(count) || count < 0 || count > MAX_COUNT) {
		raise("invalid-input");
	}
	await requireWritable(deps, deps.database, protocolId, actor);
	const owner = ownerOf(deps.registry(), namespace);
	if (owner === undefined) return [];
	const request: IdentityRequest = {
		...(await deps.context()),
		protocolId,
		namespace,
		kind: "block",
		lang: owner.lang,
	};
	return deps.asSystem(async () => {
		const ids: string[] = [];
		while (ids.length < count) {
			const id = await owner.identity.assign(request);
			// An owner that gives none now gives none to the rest either.
			if (id === undefined) return [];
			ids.push(id);
		}
		return ids;
	});
}
