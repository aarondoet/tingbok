/*
 * A plugin's write of its own blocks (`ctx.protocols.editBlocks`): every block of one type that the plugin
 * registered and that stands in a public part of the protocol is passed to the plugin's `change`, which
 * returns the block's new front matter and body (or nothing to leave it). The write is the structured
 * edit of the editors (`applyStructuredEdit`) through the write path of `protocol-write.ts`, so history
 * names the user who acted, and a frozen protocol is refused. Blocks in internal parts are never passed.
 */
import {
	type BlockUpdate,
	blockViewOf,
	type BlockView,
	updateBlock,
} from "#lib/syntax/block-edit.ts";
import {
	applyStructuredEdit,
	type Edit,
	SYSTEM_ORIGIN,
} from "#lib/syntax/edit.ts";
import type { BlockNode } from "#lib/syntax/fences.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import type { Actor } from "../permissions/types.ts";
import { type ProtocolWriteDeps, writeProtocol } from "./protocol-write.ts";

/** The change of one block; `undefined` leaves it as it is. Pure and quick: it runs inside the write. */
export type BlockChange = (block: BlockView) => BlockUpdate | undefined;

/** Whether a node is a public block of the plugin's type `lang`. */
function isOwnPublicBlock(
	node: unknown,
	lang: string,
	pluginId: string,
	registry: SyntaxRegistry,
): boolean {
	const block = node as Partial<BlockNode>;
	if (block.type !== "block") return false;
	if (block.access !== "public" || block.pluginId !== pluginId) return false;
	return registry.blockFor(block.lang as string)?.contribution.lang === lang;
}

/**
 * The edit that applies `change` to each block of the type. A block whose front matter cannot be read is
 * left alone: its text is not the plugin's to rewrite.
 */
function blocksEdit(
	lang: string,
	pluginId: string,
	change: BlockChange,
	source: string,
	registry: SyntaxRegistry,
): Edit {
	return (tree) => {
		for (const node of tree.children) {
			if (!isOwnPublicBlock(node, lang, pluginId, registry)) continue;
			const block = node as unknown as BlockNode;
			const view = blockViewOf(block, source, registry);
			const update = view && change(view);
			if (update) updateBlock(block, view, update, registry);
		}
	};
}

/** Applies a plugin's change to every public block of its type in a protocol, as one write. */
export function editBlocksIn(
	deps: ProtocolWriteDeps,
	protocolId: string,
	lang: string,
	change: BlockChange,
	actor: Actor,
): Promise<{ changed: boolean }> {
	return writeProtocol(deps, protocolId, actor, (text, registry) => {
		const source = text.toString();
		applyStructuredEdit(
			text,
			blocksEdit(lang, deps.pluginId, change, source, registry),
			SYSTEM_ORIGIN,
			registry,
		);
	});
}
