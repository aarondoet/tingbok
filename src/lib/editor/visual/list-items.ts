/*
 * The internal mark of a single list item, in the visual editor: the list item form
 * `- Call Max {internal}`, where the flag is a word in the item line's trailing brace group. The item
 * and its children are internal; a child of a marked item is inherited and cannot be unmarked alone.
 *
 * Pure: the functions take the Markdown of one block (a list is one raw block) and an offset in it.
 */

/** A list item's marker line: indentation, then the marker (`-`, `*`, `+`, `1.`, `1)`) and a space. */
const ITEM = /^([ \t]*)([-*+]|\d+[.)])[ \t]+/;

/** The brace group at the end of an item line. */
const TRAILING_BRACES = /\{[^{}\n]*\}[ \t]*$/;

/** The word `internal` as a whole attribute flag inside a brace group's text. */
const INTERNAL_FLAG = /(^|\s)internal(?=\s|$)/;
const INTERNAL_FLAG_GLOBAL = /(^|\s)internal(?=\s|$)/g;

/** One line of the block: its start offset, its text, its indentation and whether it is an item. */
interface Line {
	readonly start: number;
	readonly text: string;
	readonly indent: number;
	readonly item: boolean;
	readonly blank: boolean;
}

/** The mark of the list item at an offset. */
export interface ListItemMark {
	/** Whether the item's own line carries the flag. */
	readonly flagged: boolean;
	/** Whether a marked item above covers this item, so the mark belongs to that item. */
	readonly inherited: boolean;
}

function linesOf(source: string): Line[] {
	let start = 0;
	return source.split("\n").map((text) => {
		// The position of the first character that is not white space (the end of a blank line).
		const indent = text.search(/\S|$/);
		const line = {
			start,
			text,
			indent,
			item: ITEM.test(text),
			blank: text.trim() === "",
		};
		start += text.length + 1;
		return line;
	});
}

/** Whether an item line carries the flag in its trailing brace group. */
function flaggedLine(text: string): boolean {
	const braces = TRAILING_BRACES.exec(text);
	return (
		braces !== null && INTERNAL_FLAG.test((braces[0] as string).slice(1, -1))
	);
}

/** The line with its item's flag set or removed; the other attributes and the text stay. */
function withFlag(text: string, internal: boolean): string {
	const braces = TRAILING_BRACES.exec(text);
	const inner =
		braces === null ? undefined : (braces[0] as string).trim().slice(1, -1);
	const hasFlag = inner !== undefined && INTERNAL_FLAG.test(inner);
	if (internal === hasFlag) {
		return text;
	}
	const before = (
		braces === null ? text : text.slice(0, braces.index)
	).trimEnd();
	const words =
		inner === undefined ? "" : inner.replace(INTERNAL_FLAG_GLOBAL, " ").trim();
	let group = "";
	if (internal) {
		group = `{${words === "" ? "internal" : `${words} internal`}}`;
	} else if (words !== "") {
		group = `{${words}}`;
	}
	return [before, group].filter((part) => part !== "").join(" ");
}

/** The index of the item line at or above a line index, or undefined when there is none. */
function itemAbove(lines: readonly Line[], index: number): number | undefined {
	for (let i = index; i >= 0; i--) {
		if (lines[i]?.item) return i;
	}
	return undefined;
}

/** The index of the line that holds an offset. */
function lineAt(lines: readonly Line[], offset: number): number {
	let index = 0;
	for (let i = 0; i < lines.length; i++) {
		if ((lines[i] as Line).start > offset) break;
		index = i;
	}
	return index;
}

/** Whether a marked item above the item at a line index covers it (the item is one of its children). */
function inheritedAt(lines: readonly Line[], index: number): boolean {
	const item = lines[index] as Line;
	// Walk up through the lines that are less indented than the item: a marked one of them covers it.
	let limit = item.indent;
	for (let i = index - 1; i >= 0; i--) {
		const line = lines[i] as Line;
		if (line.blank || line.indent >= limit) continue;
		if (line.item && flaggedLine(line.text)) return true;
		limit = line.indent;
	}
	return false;
}

/**
 * The mark of the list item at an offset: the nearest item line at or above it (a continuation line
 * belongs to the item above it). Undefined when there is no list item there.
 */
export function listItemMark(
	source: string,
	offset: number,
): ListItemMark | undefined {
	const lines = linesOf(source);
	const index = itemAbove(lines, lineAt(lines, offset));
	if (index === undefined) {
		return undefined;
	}
	return {
		flagged: flaggedLine((lines[index] as Line).text),
		inherited: inheritedAt(lines, index),
	};
}

/**
 * The source with the flag of the items the range [from, to] touches set or removed. The items are the
 * top-level ones of the range, so a nested item is not marked again inside its parent. An item inside
 * a marked item is left alone. Undefined when the range holds no item.
 */
export function setListItemMarks(
	source: string,
	from: number,
	to: number,
	internal: boolean,
): string | undefined {
	const lines = linesOf(source);
	const first = itemAbove(lines, lineAt(lines, Math.min(from, to)));
	if (first === undefined) {
		return undefined;
	}
	const indices: number[] = [];
	for (let i = first; i <= lineAt(lines, Math.max(from, to)); i++) {
		if ((lines[i] as Line).item) indices.push(i);
	}
	const top = Math.min(...indices.map((i) => (lines[i] as Line).indent));
	const texts = lines.map((line) => line.text);
	for (const index of indices) {
		const line = lines[index] as Line;
		if (line.indent !== top || inheritedAt(lines, index)) continue;
		texts[index] = withFlag(line.text, internal);
	}
	return texts.join("\n");
}

/**
 * The ranges, as offsets in the block, of the marked items: the item's line down to the last line of its
 * children. A marked item inside another one has no range of its own.
 */
export function markedItemScopes(
	source: string,
): { start: number; end: number }[] {
	const lines = linesOf(source);
	const scopes: { start: number; end: number }[] = [];
	let covered = -1;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] as Line;
		if (i <= covered || !line.item || !flaggedLine(line.text)) continue;
		let last = i;
		for (let j = i + 1; j < lines.length; j++) {
			const child = lines[j] as Line;
			if (child.blank) continue;
			if (child.indent <= line.indent) break;
			last = j;
		}
		covered = last;
		const end = lines[last] as Line;
		scopes.push({ start: line.start, end: end.start + end.text.length });
	}
	return scopes;
}
