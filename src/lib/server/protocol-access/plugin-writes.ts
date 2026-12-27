/*
 * The writes of one plugin to the text of protocols (`ctx.protocols`), for whoever its code acts for: each
 * checks that actor and names them as the author of the update (`protocol-write.ts`).
 */
import type { ProtocolReader } from "@tingbok/plugin-sdk";
import type { Actor } from "../permissions/types.ts";
import { appendToItem } from "./append.ts";
import { editBlocksIn } from "./block-write.ts";
import { editFrontMatter } from "./front-matter-write.ts";
import type { ProtocolWriteDeps } from "./protocol-write.ts";

export function pluginWrites(
	deps: ProtocolWriteDeps & { pluginId: string; actor(): Actor },
): Pick<ProtocolReader, "editFrontMatter" | "editBlocks" | "appendToItem"> {
	return {
		editFrontMatter: ({ protocolId, key, change }) =>
			editFrontMatter(deps, protocolId, key, change, deps.actor()),
		editBlocks: ({ protocolId, lang, change }) =>
			editBlocksIn(deps, protocolId, lang, change, deps.actor()),
		appendToItem: (input) => appendToItem(deps, input, deps.actor()),
	};
}
