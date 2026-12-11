/*
 * The visual editor's structural operations as pure transforms of one block's Markdown source (ADR
 * 0048). The bridge applies them to the text, so the source editor, the other collaborators and undo
 * see one change per operation.
 *
 * Pure: no I/O, no `Date`, no globals.
 */
import { parse } from "#lib/syntax/parse.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { fenceFor } from "#lib/syntax/serialize.ts";
import { INTERNAL_LANG } from "#lib/syntax/internal.ts";
import { type Block, blocksOf } from "../bridge/projection.ts";

/** The brace group of a heading's attributes, when it has one. */
const BRACES = /\{[^{}\n]*\}/;

/** The word `internal` as a whole attribute flag inside a brace group's text. */
const INTERNAL_FLAG = /(^|\s)internal(?=\s|$)/;
const INTERNAL_FLAG_GLOBAL = /(^|\s)internal(?=\s|$)/g;

/** Whether a source is one heading (an ATX line) with a brace group. */
function headingParts(source: string) {
	const match = /^(#{1,6})[ \t]+(.*)$/.exec(source);
	return match === null
		? undefined
		: { marker: match[1] as string, rest: match[2] as string };
}

/**
 * The source of a block with its internal mark set or removed, or undefined when the mark cannot be
 * changed here. A heading takes the `internal` flag in its brace group (the heading form). An
 * `internal` fence is the fence form: removing the mark unwraps its body. Any other block is wrapped
 * in an `internal` fence. A block that is inside an internal part only through its heading cannot be
 * unmarked here, because the mark belongs to that heading; the caller checks for that case.
 */
export function setInternalSource(
	source: string,
	registry: SyntaxRegistry,
	internal: boolean,
): string | undefined {
	const [child] = parse(source, registry.parseOptions).children;
	if (child === undefined) {
		return undefined;
	}
	const heading = headingParts(source);
	if (child.type === "heading" && heading !== undefined) {
		return setHeadingInternal(source, heading, internal);
	}
	const lang = (child as { lang?: string }).lang;
	if (lang === INTERNAL_LANG) {
		return internal ? source : unwrapSource(source, registry);
	}
	if (!internal) {
		return undefined;
	}
	const fence = fenceFor(source);
	return `${fence}${INTERNAL_LANG}\n${source}\n${fence}`;
}

/** Adds or removes the `internal` flag of a heading's brace group. */
function setHeadingInternal(
	source: string,
	heading: { marker: string; rest: string },
	internal: boolean,
): string {
	const braces = BRACES.exec(heading.rest);
	const inner =
		braces === null ? undefined : (braces[0] as string).slice(1, -1);
	const hasFlag = inner !== undefined && INTERNAL_FLAG.test(inner);
	if (internal === hasFlag) {
		return source;
	}
	const before = (
		braces === null ? heading.rest : heading.rest.slice(0, braces.index)
	).trimEnd();
	const tail =
		braces === null
			? ""
			: heading.rest.slice(braces.index + (braces[0] as string).length);
	const words =
		inner === undefined ? "" : inner.replace(INTERNAL_FLAG_GLOBAL, " ").trim();
	let group = "";
	if (internal) {
		group = `{${words === "" ? "internal" : `${words} internal`}}`;
	} else if (words !== "") {
		group = `{${words}}`;
	}
	const joined = [before, group].filter((part) => part !== "").join(" ");
	return `${heading.marker} ${joined}${tail}`;
}

/** The body of an `internal` fence, as Markdown: the block's source without its fence. */
function unwrapSource(source: string, registry: SyntaxRegistry): string {
	// The caller has read the source as an internal fence, so it is one block.
	const [block] = blocksOf(source, registry) as [Block];
	return block.node.textContent.replace(/\n$/, "");
}

/**
 * The source with a span of its text wrapped in an inline marker (bold, italic, code), or undefined
 * when the span is empty. The markers go around the span as they are typed; nothing else changes.
 */
export function wrapSpan(
	source: string,
	from: number,
	to: number,
	marker: string,
): string | undefined {
	if (from >= to) {
		return undefined;
	}
	return `${source.slice(0, from)}${marker}${source.slice(from, to)}${marker}${source.slice(to)}`;
}

/** The ATX marker of a heading source: its `#` run and the spaces after it. */
const HEADING_MARKER = /^#{1,6}[ \t]+/;

/**
 * The source with its heading level set: 0 makes a paragraph (the marker is removed), 1 to 6 makes a
 * heading of that depth. The text and the attribute group of a heading are kept.
 */
export function levelSource(source: string, level: number): string {
	const text = source.replace(HEADING_MARKER, "");
	return level === 0 ? text : `${"#".repeat(level)} ${text}`;
}

/**
 * The source with a line prefix (a list marker, a quote marker) added to each line, or removed from
 * each line when every line already has it. The prefix toggles as one change.
 */
export function prefixSource(source: string, prefix: string): string {
	const lines = source.split("\n");
	const has = lines.every((line) => line.startsWith(prefix));
	return lines
		.map((line) => (has ? line.slice(prefix.length) : `${prefix}${line}`))
		.join("\n");
}
