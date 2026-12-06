/**
 * The parser pipeline of the document format (SPEC §4.11, step 1): unified with remark-parse,
 * the GFM parts other than task lists, frontmatter, and the in-repo wiki-link and task-status
 * extensions. The result is an mdast tree whose nodes carry source offsets.
 *
 * The parser never throws (SPEC §4.1, principle 8): an input it cannot parse yields a root
 * holding one raw node with the whole text and the error message.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals beyond the memo of compiled processors.
 */
import type { Node as MdastNode, Root } from "mdast";
import { gfmAutolinkLiteral } from "micromark-extension-gfm-autolink-literal";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { gfmStrikethrough } from "micromark-extension-gfm-strikethrough";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmAutolinkLiteralFromMarkdown } from "mdast-util-gfm-autolink-literal";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { gfmStrikethroughFromMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import remarkFrontmatter from "remark-frontmatter";
import remarkParse from "remark-parse";
import { unified } from "unified";
import {
	CORE_STATUS_CHARS,
	taskStatusFromMarkdown,
	taskStatusSyntax,
} from "./task-status.ts";
import { wikiLinkFromMarkdown, wikiLinkSyntax } from "./wiki-link.ts";

export { CORE_STATUS_CHARS };

/** A node the parser could not parse: the whole text, with the error that stopped it. */
export interface RawNode extends MdastNode {
	type: "raw";
	value: string;
	error: string;
}

export interface ParseOptions {
	/** The status characters of the task lines. Defaults to the core registry. */
	statusChars?: readonly string[];
}

/** Anything that turns a text into an mdast root. */
export interface Parser {
	parse(text: string): unknown;
}

/** The unified processor for one set of status characters. */
function createProcessor(statusChars: readonly string[]) {
	// remark-frontmatter pushes its own extensions onto these lists when the processor is frozen.
	const processor = unified().use(remarkParse).use(remarkFrontmatter);
	processor.data("micromarkExtensions", [
		// GFM without task lists: autolink literal, footnotes, strikethrough and tables.
		gfmAutolinkLiteral(),
		gfmFootnote(),
		gfmStrikethrough(),
		gfmTable(),
		wikiLinkSyntax,
		taskStatusSyntax(statusChars),
	]);
	processor.data("fromMarkdownExtensions", [
		gfmAutolinkLiteralFromMarkdown(),
		gfmFootnoteFromMarkdown(),
		gfmStrikethroughFromMarkdown(),
		gfmTableFromMarkdown(),
		wikiLinkFromMarkdown,
		taskStatusFromMarkdown,
	]);
	return processor;
}

/**
 * Processors by status set. They are pure functions of their key, so the memo changes no
 * result; it only avoids rebuilding the extension list for every parse.
 */
const processors = new Map<string, ReturnType<typeof createProcessor>>();

function processorFor(statusChars: readonly string[]) {
	const key = JSON.stringify(statusChars);
	let processor = processors.get(key);
	if (processor === undefined) {
		processor = createProcessor(statusChars);
		processors.set(key, processor);
	}
	return processor;
}

/** The end point of a text: its last line and column (1-based) and its length. */
function endPosition(text: string) {
	const lines = text.split(/\r\n|\r|\n/);
	const last = lines.at(-1) as string; // split always returns at least one line
	return {
		line: lines.length,
		column: last.length + 1,
		offset: text.length,
	};
}

/**
 * Runs a parser on a text and never throws: a failure becomes a root with one raw node that
 * covers the whole text.
 */
export function parseSafely(parser: Parser, text: string): Root {
	try {
		return parser.parse(text) as Root;
	} catch (error) {
		const raw: RawNode = {
			type: "raw",
			value: text,
			error: error instanceof Error ? error.message : String(error),
			position: {
				start: { line: 1, column: 1, offset: 0 },
				end: endPosition(text),
			},
		};
		return { type: "root", children: [raw] } as unknown as Root;
	}
}

/**
 * Parses a text into an mdast root with source offsets. The task-status characters default to
 * the core registry; the syntax registry (SPEC §4.10) supplies the full set later. Invalid status
 * characters are a programming error and throw here, outside the never-throws guarantee.
 */
export function parse(text: string, options: ParseOptions = {}): Root {
	const statusChars = options.statusChars ?? CORE_STATUS_CHARS;
	return parseSafely(processorFor(statusChars), text);
}
