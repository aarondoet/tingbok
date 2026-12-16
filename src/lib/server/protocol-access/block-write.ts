/*
 * A plugin's write of its own blocks (`ctx.protocols.editBlocks`): every block of one type that the plugin
 * registered and that stands in a public part of the protocol is passed to the plugin's `change`, which
 * returns the block's new front matter and body (or nothing to leave it). The write is the structured
 * edit of the editors (`applyStructuredEdit`) through the write path of `protocol-write.ts`, so history
 * names the user who acted, and a frozen protocol is refused. Blocks in internal parts are never passed.
 */
import { Document as YamlDocument } from "yaml";
import {
	applyStructuredEdit,
	markRewritten,
	type Edit,
	SYSTEM_ORIGIN,
} from "#lib/syntax/edit.ts";
import type { BlockNode } from "#lib/syntax/fences.ts";
import { parse } from "#lib/syntax/parse.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { serialize } from "#lib/syntax/serialize.ts";
import {
	type FrontMatterActor,
	type ProtocolWriteDeps,
	writeProtocol,
} from "./protocol-write.ts";
import type { AppendIn } from "./history.ts";

/** A block as the plugin's change sees it: its front matter (an object) and its Markdown body. */
export interface BlockView {
	readonly data: Readonly<Record<string, unknown>>;
	readonly body: string;
}

/** What a change writes: the front matter as a whole and the body; a field left out keeps its value. */
export interface BlockUpdate {
	readonly data?: Readonly<Record<string, unknown>>;
	readonly body?: string;
}

/** The change of one block; `undefined` leaves it as it is. Pure and quick: it runs inside the write. */
export type BlockChange = (block: BlockView) => BlockUpdate | undefined;

export type BlockWriteDeps = ProtocolWriteDeps & {
	/** The plugin whose blocks the write may change. */
	pluginId: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
			if (block.frontMatter.error !== undefined) continue;
			const data = isRecord(block.frontMatter.data)
				? block.frontMatter.data
				: {};
			const body = serialize(
				{ type: "root", children: block.children ?? [] } as never,
				registry,
				{ source },
			);
			const update = change({ data, body });
			if (update === undefined) continue;
			updateBlock(block, data, body, update, registry);
		}
	};
}

/** Writes an update into a parsed block: its front matter keeps comments and key order, its body is re-parsed. */
function updateBlock(
	block: BlockNode,
	data: Readonly<Record<string, unknown>>,
	body: string,
	update: BlockUpdate,
	registry: SyntaxRegistry,
): void {
	const next = update.data ?? data;
	const nextBody = update.body ?? body;
	const dataChanged = JSON.stringify(next) !== JSON.stringify(data);
	const bodyChanged = nextBody !== body;
	if (!dataChanged && !bodyChanged) return;
	const mutable = block as unknown as {
		frontMatter: BlockNode["frontMatter"];
		children?: unknown[];
	};
	if (dataChanged) {
		const document = block.frontMatter.document ?? new YamlDocument({});
		for (const key of Object.keys(data)) {
			if (!(key in next)) document.delete(key);
		}
		for (const [key, value] of Object.entries(next)) {
			if (JSON.stringify(value) !== JSON.stringify(data[key])) {
				document.set(key, value);
			}
		}
		mutable.frontMatter = { ...block.frontMatter, data: next, document };
	}
	if (bodyChanged) {
		// The new nodes carry the positions of their own text, not the source's: they are written canonically.
		const children = parse(nextBody, registry.parseOptions).children;
		markRewritten(children);
		mutable.children = children;
	}
	markRewritten([block]);
}

/** Applies a plugin's change to every public block of its type in a protocol, as one write. */
export function editBlocksIn(
	deps: BlockWriteDeps,
	protocolId: string,
	lang: string,
	change: BlockChange,
	actor: FrontMatterActor,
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

/**
 * The write as the plugin reader takes it: bound to the plugin's id, this instance's syntax registry, the
 * collaboration append and the refresh of this instance's open rooms after a commit.
 */
export function blockWriter(
	deps: Omit<
		BlockWriteDeps,
		"registry" | "appendIn" | "afterCommit" | "pluginId"
	>,
	pluginId: string,
	registry: () => SyntaxRegistry,
	appendIn: AppendIn,
	afterCommit: (protocolId: string) => void,
): (
	protocolId: string,
	lang: string,
	change: BlockChange,
	actor: FrontMatterActor,
) => Promise<{ changed: boolean }> {
	return (protocolId, lang, change, actor) =>
		editBlocksIn(
			{ ...deps, pluginId, registry, appendIn, afterCommit },
			protocolId,
			lang,
			change,
			actor,
		);
}
