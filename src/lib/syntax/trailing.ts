/**
 * The trailing attribute block of a line: the `{…}` at the end of a list item's first paragraph or of
 * a heading. The block is read from the last text node of the line, after the Markdown parser and
 * before the inline tokens (which would split a `#id` of the block).
 *
 * A brace written as `\{` in the source is literal text, not the start of a block. Markdown drops
 * the backslash, so the reader looks at the source: the n-th `{` of the text value is the n-th `{`
 * of the source, which is escaped when a backslash precedes it. The serializer escapes the same way
 * when a changed line would otherwise read its text as a block.
 *
 * A malformed group that holds the bare word `internal` stays text and marks the line internal (fail
 * closed; see `attributes.ts`). It is never escaped by the serializer, so an edit cannot make it public.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type { Heading, Paragraph, Text } from "mdast";
import {
	type Attributes,
	findTrailingBlock,
	mentionsInternal,
} from "./attributes.ts";
import { commentRunStart } from "./suppression.ts";
import type { Loose } from "./suppression-comment.ts";

/** A phrasing parent whose last text node may end in a block: a list item's paragraph or a heading. */
export type Line = Paragraph | Heading;

/** A block that does not parse: its text, and whether it holds the bare word `internal`. */
export interface MalformedBlock {
	readonly group: string;
	readonly internal: boolean;
}

/**
 * What the reader found at the end of a line: a block that parses, or one that does not. A block
 * that parses may still come after an earlier group that holds the word `internal` (`hidden`): the
 * line is internal then, because an internal part written mid-line must not turn public when the
 * compile appends the line's ID.
 */
export type TrailingBlock =
	| {
			readonly attributes: Attributes;
			readonly malformed?: undefined;
			readonly hidden?: MalformedBlock;
	  }
	| { readonly attributes?: undefined; readonly malformed: MalformedBlock };

/**
 * The first group before `end` (the start of the trailing block) that holds the bare word `internal`
 * and is not escaped. The group runs to its closing brace, or to `end` when it does not close first.
 */
function earlierInternalGroup(
	node: Text,
	value: string,
	end: number,
	source: string,
): MalformedBlock | undefined {
	for (const match of value.matchAll(/\{/g)) {
		const start = match.index;
		if (start >= end) {
			break;
		}
		if (isEscapedBrace(node, start, source)) {
			continue;
		}
		const before = value.slice(start, end);
		const close = before.indexOf("}");
		const group = close === -1 ? before : before.slice(0, close + 1);
		if (mentionsInternal(group)) {
			return { group, internal: true };
		}
	}
	return undefined;
}

/**
 * Whether the `{` at a value index of a text node is escaped (`\{`) in the source. The n-th `{` of
 * the value is the n-th `{` of the node's source, because Markdown turns escapes and entities into
 * other text but keeps each brace of the value. Without a position the brace is not escaped.
 */
export function isEscapedBrace(
	node: Text,
	at: number,
	source: string,
): boolean {
	const start = node.position?.start.offset;
	const end = node.position?.end.offset;
	if (start === undefined || end === undefined || end > source.length) {
		return false;
	}
	const wanted = node.value.slice(0, at).split("{").length - 1;
	const text = source.slice(start, end);
	let index = -1;
	for (let seen = 0; seen <= wanted; seen++) {
		index = text.indexOf("{", index + 1);
		if (index === -1) {
			return false;
		}
	}
	let slashes = 0;
	for (let before = index - 1; before >= 0 && text[before] === "\\"; before--) {
		slashes += 1;
	}
	return slashes % 2 === 1;
}

/**
 * Shortens a text node to the start of its value. A text that was exactly its source keeps being it, with its
 * end moved, so the inline tokens (`@name`, `#tag`) of the line are still read; see `inline.ts`.
 */
function keepStart(text: Text, rest: string): void {
	const { start, end } = text.position ?? {};
	if (
		start?.offset !== undefined &&
		end?.offset !== undefined &&
		end.offset - start.offset === text.value.length
	) {
		const lines = rest.split("\n");
		text.position = {
			start,
			end: {
				line: start.line + lines.length - 1,
				column:
					(lines.length === 1 ? start.column : 1) +
					(lines.at(-1) as string).length,
				offset: start.offset + rest.length,
			},
		};
	}
	text.value = rest;
}

/**
 * Reads the trailing block of a line and removes it from the text when it parses. Returns undefined
 * when the line ends in no block, or when the block is escaped. A parsed block is removed, and a line
 * left empty loses its text node. A malformed block stays as text.
 */
export function readTrailingBlock(
	line: Line,
	source: string,
): TrailingBlock | undefined {
	// The block sits before the line's trailing suppression comments (suppression.ts).
	const children = line.children as unknown as Loose[];
	const at = commentRunStart(children);
	const last = children[at - 1];
	if (last?.type !== "text") {
		return undefined;
	}
	const text = last as unknown as Text;
	const value = at < children.length ? text.value.trimEnd() : text.value;
	const found = findTrailingBlock(value);
	if (found === undefined || isEscapedBrace(text, found.start, source)) {
		return undefined;
	}
	if (found.malformed) {
		return {
			malformed: {
				group: found.group,
				internal: mentionsInternal(found.group),
			},
		};
	}
	const hidden = earlierInternalGroup(text, value, found.start, source);
	const rest = value.slice(0, found.start).trimEnd();
	if (rest === "") {
		children.splice(at - 1, 1);
	} else {
		keepStart(text, rest);
	}
	return hidden === undefined
		? { attributes: found.attributes }
		: { attributes: found.attributes, hidden };
}
