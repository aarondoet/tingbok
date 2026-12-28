/*
 * Reading and changing one parsed block for code that knows a block as its front matter and its Markdown body
 * (`ctx.protocols.editBlocks` and the draft of `ctx.protocols.edit`). The front matter keeps its comments and the
 * order of its keys; a changed body is parsed again. Pure.
 */
import { Document as YamlDocument } from "yaml";
import { markRewritten } from "./edit.ts";
import type { BlockNode } from "./fences.ts";
import { parse } from "./parse.ts";
import type { SyntaxRegistry } from "./registry.ts";
import { serialize } from "./serialize.ts";

/** A block as a change sees it: its front matter (an object) and its body. */
export interface BlockView {
	readonly data: Readonly<Record<string, unknown>>;
	readonly body: string;
}

/** What a change writes: the front matter as a whole and the body; a field left out keeps its value. */
export interface BlockUpdate {
	readonly data?: Readonly<Record<string, unknown>>;
	readonly body?: string;
}

/** The front matter and body of a block of `source`; `undefined` when its front matter cannot be read. */
export function blockViewOf(
	block: BlockNode,
	source: string,
	registry: SyntaxRegistry,
): BlockView | undefined {
	if (block.frontMatter.error !== undefined) return undefined;
	return {
		// Without an error the parser gives a mapping (`{}` for an empty front matter).
		data: block.frontMatter.data as Readonly<Record<string, unknown>>,
		// A type with a text body has no parsed children.
		body:
			block.body ??
			serialize({ type: "root", children: block.children } as never, registry, {
				source,
			}),
	};
}

/** Writes an update into a parsed block, whose current front matter and body are `view`. */
export function updateBlock(
	block: BlockNode,
	{ data, body }: BlockView,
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
		body?: string;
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
		// Without its last key a block has no front matter.
		mutable.frontMatter =
			Object.keys(next).length === 0
				? { source: "", line: block.frontMatter.line, data: {} }
				: { ...block.frontMatter, data: next, document };
	}
	if (bodyChanged && block.body !== undefined) {
		mutable.body = nextBody;
	} else if (bodyChanged) {
		// The new nodes carry the positions of their own text, not the source's: they are written canonically.
		const children = parse(nextBody, registry.parseOptions).children;
		markRewritten(children);
		mutable.children = children;
	}
	markRewritten([block]);
}
