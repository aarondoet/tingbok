/*
 * The projection of the text onto the visual model (ADR 0048): the top-level blocks of `parse(text)`,
 * each with its source span, and the ProseMirror document they make. The visual view always equals
 * the projection of the text, so a text that does not parse shows what the parser produces.
 *
 * Pure: no I/O, no `Date`, no globals.
 */
import type { Node as ProseNode } from "@tiptap/pm/model";
import { parse } from "#lib/syntax/parse.ts";
import { bridgeSchema } from "./schema.ts";

/** A top-level block: its span in the text and its visual node. */
export interface Block {
	readonly start: number;
	readonly end: number;
	readonly node: ProseNode;
}

/** The separator between blocks when a visual edit writes blocks back as text. */
export const BLOCK_SEPARATOR = "\n\n";

/** An ATX heading on one line: its marker (group 1), a space or tab, and the text (group 2). */
const ATX_HEADING = /^(#{1,6})[ \t]+(.*)$/;

/** The text nodes of a text, none for an empty one (ProseMirror refuses empty text nodes). */
function textContent(text: string): ProseNode[] {
	return text === "" ? [] : [bridgeSchema.text(text)];
}

/**
 * The visual node of a parsed top-level block. A heading is shown as a heading only when it is an
 * ATX heading whose marker has the heading's depth; anything else is a raw block.
 */
function nodeFor(type: string, depth: number, source: string): ProseNode {
	if (type === "paragraph") {
		return bridgeSchema.nodes.paragraph.create(null, textContent(source));
	}
	// The regular expression matches one line only, so a multi-line source is never a heading here.
	const atx = ATX_HEADING.exec(source);
	if (
		type === "heading" &&
		atx !== null &&
		(atx[1] as string).length === depth
	) {
		return bridgeSchema.nodes.heading.create(
			{ level: depth },
			textContent(atx[2] as string),
		);
	}
	return bridgeSchema.nodes.rawBlock.create(null, textContent(source));
}

/**
 * The top-level blocks of a text, in document order. A text without blocks (empty, or only blank
 * lines) has one empty paragraph at its end, so every text has at least one block.
 */
export function blocksOf(text: string): Block[] {
	const children = parse(text).children;
	if (children.length === 0) {
		return [
			{
				start: text.length,
				end: text.length,
				node: nodeFor("paragraph", 0, ""),
			},
		];
	}
	return children.map((child) => {
		const position = child.position as {
			start: { offset: number };
			end: { offset: number };
		};
		const start = position.start.offset;
		const end = position.end.offset;
		const depth = child.type === "heading" ? child.depth : 0;
		return {
			start,
			end,
			node: nodeFor(child.type, depth, text.slice(start, end)),
		};
	});
}

/** The visual document of a text: the nodes of `blocksOf(text)`. */
export function projectDocument(text: string): ProseNode {
	return bridgeSchema.nodes.doc.create(
		null,
		blocksOf(text).map((block) => block.node),
	);
}

/**
 * The Markdown of one visual node. Headings get their `#` marker back; every other node is its own
 * text (paragraphs and raw blocks hold their source).
 */
export function blockText(node: ProseNode): string {
	if (node.type.name === "heading") {
		return `${"#".repeat(Number(node.attrs.level))} ${node.textContent}`;
	}
	return node.textContent;
}

/** The Markdown of the blocks `from` to `to` (exclusive), joined as blocks. */
export function blocksText(doc: ProseNode, from: number, to: number): string {
	const parts: string[] = [];
	for (let index = from; index < to; index += 1) {
		parts.push(blockText(doc.child(index)));
	}
	return parts.join(BLOCK_SEPARATOR);
}

/**
 * The blocks that differ between two visual documents: the first differing index, and the end of
 * the differing range in each (exclusive). Blocks equal at both ends are outside the range.
 */
export function changedRange(
	before: ProseNode,
	after: ProseNode,
): { first: number; oldEnd: number; newEnd: number } {
	const oldCount = before.childCount;
	const newCount = after.childCount;
	const shortest = Math.min(oldCount, newCount);
	let first = 0;
	while (first < shortest && before.child(first).eq(after.child(first))) {
		first += 1;
	}
	let trailing = 0;
	while (
		trailing < shortest - first &&
		before
			.child(oldCount - 1 - trailing)
			.eq(after.child(newCount - 1 - trailing))
	) {
		trailing += 1;
	}
	return { first, oldEnd: oldCount - trailing, newEnd: newCount - trailing };
}
