/**
 * Corrections of the source positions that remark-parse gets wrong: the position fit, for list
 * items that overlap, and the position fill, for nodes without a position.
 *
 * The position fit: when a list item ends with an unclosed fenced code block and a sibling item
 * follows, the library (mdast-util-from-markdown 2.1.0, under remark-parse 11.0.0) gives the item
 * an end offset past the start of that sibling: its "fix position" step falls back to the end of
 * the sibling's prefix instead of its start. The tree's shape is right; only the offset is wrong.
 *
 * The fit touches only that case: in a list, an item that ends past the start of the next item
 * is moved back to that start, with the descendants that run past it too. The line and column of
 * each moved point are recomputed. Every other node keeps the offsets the library gave it, so a
 * defect elsewhere cannot be moved to a different node. A tree whose list items do not overlap is
 * unchanged. Upstream report: see docs/dependencies.md.
 *
 * The position fill: a web or mail address whose source holds an escape or an entity
 * (`a\@example.org`) becomes a link only after the parse, when mdast-util-gfm-autolink-literal
 * replaces its text node by new nodes without a position. Everything that reads a tree relies on
 * positions, so these nodes get the place of the text they replaced.
 *
 * Pure and isomorphic: string operations only.
 */
import type { Root } from "mdast";

/** A point of a position, as mdast gives it. */
interface Point {
	line: number;
	column: number;
	offset: number;
}

/** A node with an optional position and children, seen without its precise mdast type. */
interface Fitted {
	type: string;
	position?: { start: Point; end: Point };
	children?: Fitted[];
}

/**
 * Fits the list item offsets of a parsed tree to its text, in place, and returns the same tree.
 * Idempotent: a fitted tree is returned unchanged.
 */
export function fitSiblingOffsets(tree: Root, text: string): Root {
	visit(tree as unknown as Fitted, text);
	return tree;
}

/** Visits every node; each list is fitted before its children are visited. */
function visit(node: Fitted, text: string): void {
	if (node.type === "list") {
		fitItems(node, text);
	}
	for (const child of node.children ?? []) {
		visit(child, text);
	}
}

/** Moves each item that runs past the start of the next item back to that start. */
function fitItems(list: Fitted, text: string): void {
	const items = list.children ?? [];
	for (let index = 0; index + 1 < items.length; index++) {
		const item = items[index] as Fitted;
		const nextStart = (items[index + 1] as Fitted).position?.start.offset;
		if (item.position !== undefined && nextStart !== undefined) {
			settle(item, nextStart, text);
		}
	}
}

/** Moves a node that runs past `limit` back to it, with the descendants that run past it too. */
function settle(node: Fitted, limit: number, text: string): void {
	const position = node.position as { start: Point; end: Point };
	if (position.start.offset > limit) {
		moveTo(position.start, limit, text);
	}
	if (position.end.offset > limit) {
		moveTo(position.end, limit, text);
	}
	for (const child of node.children ?? []) {
		if (child.position !== undefined && child.position.end.offset > limit) {
			settle(child, limit, text);
		}
	}
}

/** Sets a point to an offset, with the line and column the offset has in the text. */
function moveTo(point: Point, offset: number, text: string): void {
	const before = text.slice(0, offset).split(/\r\n|\r|\n/);
	point.offset = offset;
	point.line = before.length;
	point.column = (before.at(-1) as string).length + 1; // split always returns at least one line
}

/**
 * Gives every node of a parsed tree that has no position the place of the text it came from, in
 * place, and returns the same tree. The place of single pieces is not known: the first piece takes
 * the whole of the replaced text and the others are empty at its end, so siblings never overlap.
 */
export function fillPositions(tree: Root): Root {
	fill(tree as unknown as Fitted);
	return tree;
}

/** Fills the children of a node that has a position, then theirs. */
function fill(parent: Fitted): void {
	const children = parent.children ?? [];
	const { start, end } = parent.position as { start: Point; end: Point };
	let from = start;
	children.forEach((child, index) => {
		if (child.position === undefined) {
			const next = children
				.slice(index)
				.find((sibling) => sibling.position !== undefined);
			const to = next?.position?.start ?? end;
			child.position = { start: { ...from }, end: { ...to } };
		}
		from = child.position.end;
		fill(child);
	});
}
