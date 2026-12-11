/*
 * Maps positions between the visual document and the text (ADR 0048). The collaborators' cursors
 * are Yjs relative positions in the text; the visual editor shows them at the matching position of
 * its document, and sends its own selection the other way.
 *
 * A block's visible content starts after its marker (a heading's `#` and spaces), or at its own
 * source for a paragraph and a raw block, or at its body for a block of a registered type. A position
 * that falls outside the content of a block maps to the nearest position inside it.
 *
 * Pure: no I/O, no `Date`, no globals.
 */
import type { Node as ProseNode } from "@tiptap/pm/model";
import type { Block } from "../bridge/projection.ts";
import { langOf } from "../bridge/schema.ts";

/** The offset inside a block's source where its visible content starts. */
function contentStart(node: ProseNode, source: string): number {
	if (node.type.name === "heading") {
		return /^#{1,6}[ \t]+/.exec(source)?.[0].length ?? 0;
	}
	if (langOf(node.type.name) === undefined) {
		return 0;
	}
	// A block of a registered type ends with its body, then a closing line break and its fence. An
	// unclosed block has no fence, and its body ends the block.
	const fence = /`+$/.exec(source)?.[0] ?? "";
	const body = node.textContent;
	const closing = fence === "" || body === "" || body.endsWith("\n") ? 0 : 1;
	const bodyEnd = source.length - fence.length - closing;
	const start = bodyEnd - body.length;
	return start >= 0 && source.slice(start, bodyEnd) === body ? start : 0;
}

/** The position of each top-level block in the document, in order. */
function blockStarts(doc: ProseNode): number[] {
	const starts: number[] = [];
	let position = 0;
	for (let index = 0; index < doc.childCount; index += 1) {
		starts.push(position);
		position += doc.child(index).nodeSize;
	}
	return starts;
}

/** The text offset of a position of the visual document. */
export function textOffsetOf(
	doc: ProseNode,
	text: string,
	blocks: readonly Block[],
	position: number,
): number {
	const starts = blockStarts(doc);
	let index = starts.findLastIndex((start) => start < position);
	if (index < 0) {
		index = 0;
	}
	const block = blocks[index];
	const node = doc.child(index);
	if (block === undefined) {
		return text.length;
	}
	const inside = Math.min(
		Math.max(position - (starts[index] as number) - 1, 0),
		node.content.size,
	);
	return (
		block.start +
		contentStart(node, text.slice(block.start, block.end)) +
		inside
	);
}

/** The position of a text offset in the visual document. */
export function positionOf(
	doc: ProseNode,
	text: string,
	blocks: readonly Block[],
	offset: number,
): number {
	const starts = blockStarts(doc);
	let index = blocks.findLastIndex((block) => block.start <= offset);
	if (index < 0) {
		index = 0;
	}
	const block = blocks[index];
	if (block === undefined) {
		return 1;
	}
	const node = doc.child(index);
	const inside = Math.min(
		Math.max(
			offset -
				block.start -
				contentStart(node, text.slice(block.start, block.end)),
			0,
		),
		node.content.size,
	);
	return (starts[index] as number) + 1 + inside;
}

/** Whether a top-level node is an agenda item (a level-2 heading). */
function isAgendaItem(node: ProseNode): boolean {
	return node.type.name === "heading" && node.attrs.level === 2;
}

/** The agenda position (0-based) of the top-level block at `index`, or undefined when it is not an agenda item. */
export function agendaPositionAt(
	doc: ProseNode,
	index: number,
): number | undefined {
	if (index < 0 || index >= doc.childCount || !isAgendaItem(doc.child(index))) {
		return undefined;
	}
	let position = 0;
	for (let current = 0; current < index; current += 1) {
		if (isAgendaItem(doc.child(current))) {
			position += 1;
		}
	}
	return position;
}

/** The number of agenda items in a document. */
export function agendaCount(doc: ProseNode): number {
	let count = 0;
	for (let index = 0; index < doc.childCount; index += 1) {
		if (isAgendaItem(doc.child(index))) {
			count += 1;
		}
	}
	return count;
}
