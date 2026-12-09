/**
 * The combined view of a split parse. The blocks stay as the parser made
 * them: the view adds each block's start offset and line offset when a position is read, so no
 * node is copied and a cached block is never changed. `toRoot` materialises the view as one mdast
 * tree (with copied nodes), for the places that need a plain tree, such as the equivalence tests.
 *
 * Pure and isomorphic.
 */
import type { Root } from "mdast";
import { markAccess } from "./internal.ts";
import { type BlockDefinition, type SplitParse, endPosition } from "./parse.ts";

/** A position as mdast states it. */
interface Point {
	line: number;
	column: number;
	offset: number;
}

/** A block of the combined view. */
export interface CombinedBlock {
	/** The offset of the block's first character in the text. */
	readonly start: number;
	/** The number of line endings before the block, added to each of its line numbers. */
	readonly lineOffset: number;
	/** The block's own tree. Its positions are relative to the block; it is never changed. */
	readonly tree: Root;
}

/** The combined view: the blocks in document order, and the definitions of the whole document. */
export interface CombinedTree {
	readonly text: string;
	readonly blocks: readonly CombinedBlock[];
	/** Every definition of the document, in document order, at any depth. */
	readonly definitions: readonly BlockDefinition[];
}

/** The number of line endings in a text (`\r\n`, `\r` or `\n`, each counted once). */
function countLineEndings(text: string): number {
	return text.match(/\r\n|\r|\n/g)?.length ?? 0;
}

/** Builds the combined view of a split parse. No node is copied. */
export function combine(split: SplitParse): CombinedTree {
	const blocks: CombinedBlock[] = [];
	const definitions: BlockDefinition[] = [];
	let lineOffset = 0;
	let previous = 0;
	for (const block of split.blocks) {
		lineOffset += countLineEndings(split.text.slice(previous, block.start));
		previous = block.start;
		blocks.push({ start: block.start, lineOffset, tree: block.tree });
		definitions.push(...block.definitions);
	}
	return { text: split.text, blocks, definitions };
}

/** A position of a block's tree, as a position of the whole text. */
export function locate(block: CombinedBlock, point: Point): Point {
	return {
		line: point.line + block.lineOffset,
		column: point.column,
		offset: point.offset + block.start,
	};
}

/** A node of a block with its positions moved to the whole text. Copies the node, not its block. */
function copyNode(node: Record<string, unknown>, block: CombinedBlock) {
	const position = node.position as { start: Point; end: Point };
	const copy: Record<string, unknown> = {
		...node,
		position: {
			start: locate(block, position.start),
			end: locate(block, position.end),
		},
	};
	if (typeof node.bodyOffset === "number") {
		copy.bodyOffset = node.bodyOffset + block.start;
	}
	if (Array.isArray(node.children)) {
		copy.children = (node.children as Record<string, unknown>[]).map((child) =>
			copyNode(child, block),
		);
	}
	return copy;
}

/**
 * The top-level nodes of a block, with positions moved to the whole text. Copies the nodes, not
 * the block, so the block's own tree is never changed.
 */
export function blockNodes(block: CombinedBlock): Record<string, unknown>[] {
	return (block.tree.children as unknown as Record<string, unknown>[]).map(
		(child) => copyNode(child, block),
	);
}

/**
 * Materialises the combined view as one mdast tree whose positions are those of the whole text.
 * Equal to `parse` of the same text, access marks included.
 */
export function toRoot(combined: CombinedTree): Root {
	const children = combined.blocks.flatMap((block) => blockNodes(block));
	// The access marks are those of the whole text: a scope may start in one block and run into the next.
	return markAccess({
		type: "root",
		children,
		position: {
			start: { line: 1, column: 1, offset: 0 },
			end: endPosition(combined.text),
		},
	} as unknown as Root);
}
