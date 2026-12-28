/*
 * The writes of one plugin to the text of protocols (`ctx.protocols`), for whoever its code acts for: each
 * checks that actor and names them as the author of the update (`protocol-write.ts`). At system level the plugin's
 * manifest declares the writes.
 */
import type { ProtocolReader } from "@tingbok/plugin-sdk";
import type { Actor } from "../permissions/types.ts";
import { appendToItem } from "./append.ts";
import { editBlocksIn } from "./block-write.ts";
import { editProtocol } from "./draft-write.ts";
import { editFrontMatter } from "./front-matter-write.ts";
import { type IssueDeps, issueIds } from "./issue-ids.ts";
import type { ProtocolWriteDeps } from "./protocol-write.ts";

export function pluginWrites(
	deps: ProtocolWriteDeps &
		IssueDeps & {
			actor(): Actor;
			/** Refuses a system-level write the manifest does not declare. */
			demand(right: "edit", actor: Actor): void;
		},
): Pick<
	ProtocolReader,
	"edit" | "editFrontMatter" | "editBlocks" | "appendToItem" | "issueIds"
> {
	/** Whoever the code acts for, once they may write at all. */
	const writer = (): Actor => {
		const actor = deps.actor();
		deps.demand("edit", actor);
		return actor;
	};
	return {
		edit: async ({ protocolId, change }) =>
			editProtocol(deps, protocolId, change, writer()),
		editFrontMatter: async ({ protocolId, key, change }) =>
			editFrontMatter(deps, protocolId, key, change, writer()),
		editBlocks: async ({ protocolId, lang, change }) =>
			editBlocksIn(deps, protocolId, lang, change, writer()),
		appendToItem: async (input) => appendToItem(deps, input, writer()),
		issueIds: async (input) => issueIds(deps, input, writer()),
	};
}
