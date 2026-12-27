/*
 * A plugin's write of one front-matter key (`ctx.protocols.editFrontMatter`). It is the same path a
 * structured edit of the editors takes: the write path of `protocol-write.ts` (the checks, the lock, the
 * append with its author), and the edit runs on the parsed tree.
 */
import { frontMatterOf, withFrontMatterKey } from "#lib/syntax/draft.ts";
import { replaceText, SYSTEM_ORIGIN } from "#lib/syntax/edit.ts";
import type { Actor } from "../permissions/types.ts";
import { type ProtocolWriteDeps, writeProtocol } from "./protocol-write.ts";

/** The new value of a key from its current one; `undefined` removes the key. */
export type FrontMatterChange = (current: unknown) => unknown;

/**
 * Changes one key of a protocol's front matter. Returns whether the text changed; an unchanged value
 * writes nothing. Throws the typed errors of the protocol (not found, forbidden, frozen).
 */
export function editFrontMatter(
	deps: ProtocolWriteDeps,
	protocolId: string,
	key: string,
	change: FrontMatterChange,
	actor: Actor,
): Promise<{ changed: boolean }> {
	return writeProtocol(deps, protocolId, actor, (text, registry) => {
		const source = text.toString();
		const current = frontMatterOf(source, registry)?.[key];
		const next = change(current);
		if (JSON.stringify(next) === JSON.stringify(current)) return;
		replaceText(
			text,
			withFrontMatterKey(source, key, next, registry),
			SYSTEM_ORIGIN,
		);
	});
}
