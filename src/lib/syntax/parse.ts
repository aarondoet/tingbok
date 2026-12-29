/**
 * The parser pipeline of the document format: unified with remark-parse,
 * the GFM parts other than task lists, frontmatter, and the in-repo wiki-link and task-status
 * extensions. The result is an mdast tree whose nodes carry source offsets.
 *
 * The parser never throws: an input it cannot parse yields a root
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
import type { BlockCache } from "./block-cache.ts";
import { type BlockTable, applyFences } from "./fences.ts";
import { applyInlineTokens, type InlineRule } from "./inline.ts";
import {
	CORE_BLOCK_TABLE,
	markAccess,
	markUnclosedFences,
} from "./internal.ts";
import { fillPositions, fitSiblingOffsets } from "./positions.ts";
import { frontMatterEnd, splitStarts } from "./split.ts";
import { applyTaskLines, CORE_STATUSES, type StatusEntry } from "./taskline.ts";
import { taskStatusFromMarkdown, taskStatusSyntax } from "./task-status.ts";
import { wikiLinkFromMarkdown, wikiLinkSyntax } from "./wiki-link.ts";

/** A node the parser could not parse: the whole text, with the error that stopped it. */
export interface RawNode extends MdastNode {
	type: "raw";
	value: string;
	error: string;
}

export interface ParseOptions {
	/** The statuses of the task lines: their characters and identifiers. Defaults to the core registry. */
	statuses?: readonly StatusEntry[];
	/** The plugins' inline triggers (the registry supplies them). Core's tokens are always on. */
	inlineTriggers?: readonly InlineRule[];
	/** The registered block types. Without them every fence stays a code node. */
	blocks?: BlockTable;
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
export function endPosition(text: string) {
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

/** The checkbox characters of a status list, in order. */
const charsOf = (statuses: readonly StatusEntry[]): string[] =>
	statuses.map((entry) => entry.char);

/**
 * Parses a text into an mdast root with source offsets. The statuses default to the core registry;
 * the syntax registry supplies the full set. Invalid status characters are a programming error and
 * throw here, outside the never-throws guarantee.
 */
export function parse(text: string, options: ParseOptions = {}): Root {
	const statuses = options.statuses ?? CORE_STATUSES;
	const blocks = options.blocks ?? CORE_BLOCK_TABLE;
	const tree = applyTaskLines(
		fillPositions(
			fitSiblingOffsets(
				parseSafely(processorFor(charsOf(statuses)), text),
				text,
			),
		),
		statuses,
		text,
	);
	const inline = applyInlineTokens(tree, options.inlineTriggers ?? []);
	const fenced = applyFences(inline, text, blocks, (body) =>
		parse(body, { ...options, blocks }),
	);
	return markAccess(markUnclosedFences(fenced, text));
}

/** The version of the parse rules. Changing it makes every cached block parse stale. */
export const PARSER_VERSION = "7";

/**
 * The fingerprint of the parse rules: the parser version, the statuses (characters and
 * identifiers), the inline triggers, each trigger by its string, pattern and flags, and the blocks.
 */
export function parserFingerprint(
	statuses: readonly StatusEntry[] = CORE_STATUSES,
	inlineTriggers: readonly InlineRule[] = [],
	blocks = CORE_BLOCK_TABLE.fingerprint,
): string {
	return JSON.stringify({
		parser: PARSER_VERSION,
		statuses: statuses.map((entry) => [entry.char, entry.status]),
		inlineTriggers: inlineTriggers.map((rule) => [
			rule.trigger,
			rule.pattern.source,
			rule.pattern.flags,
		]),
		blocks,
	});
}

/**
 * A label normalised the way micromark matches labels: whitespace collapsed and trimmed, then
 * case folded. Copied here because micromark's own helper is a transitive dependency.
 */
export function normalizeLabel(label: string): string {
	return label
		.replace(/[\t\n\r ]+/g, " ")
		.replace(/^ | $/g, "")
		.toLowerCase()
		.toUpperCase();
}

/** A definition of a block: a link reference definition or a footnote definition, at any depth. */
export interface BlockDefinition {
	kind: "link" | "footnote";
	/** The label as written. */
	label: string;
	/** The kind and the normalised label: what references are matched by. */
	key: string;
}

/**
 * The syntactic parse of one agenda block. The tree's positions are relative to the
 * block's own text. The block's definitions are the same whatever definitions it was parsed with.
 */
export interface BlockParse {
	readonly tree: Root;
	readonly definitions: readonly BlockDefinition[];
	/** The keys of the stand-in definitions the tree was parsed with, one per line. */
	readonly standIns: string;
}

/** One block of a split parse: its start offset in the text, and its parse. */
export interface ParsedBlock extends BlockParse {
	readonly start: number;
}

/** A text parsed block by block. */
export interface SplitParse {
	readonly text: string;
	readonly blocks: readonly ParsedBlock[];
}

export interface BlockParseOptions extends ParseOptions {
	/** The session's cache of block parses. Without one, every block is parsed. */
	cache?: BlockCache<BlockParse>;
	/** Called with the text of every block the parser runs on, so tests can count the parses. */
	onParse?: (blockText: string) => void;
}

/** The longest label the format allows (CommonMark), which bounds the candidate search. */
const MAX_LABEL_LENGTH = 999;

/**
 * The keys a block's text could refer to: every bracketed span `[…]` of the text, read as a link
 * label and, with a leading caret, as a footnote label. Every label that a reference can use lies
 * in such a span, so the set is a superset of what the parser matches.
 */
function referenceKeys(text: string): Set<string> {
	const keys = new Set<string>();
	const opens: number[] = [];
	const closes: number[] = [];
	for (let index = 0; index < text.length; index++) {
		const char = text.charAt(index);
		if (char === "[") {
			opens.push(index);
		} else if (char === "]") {
			closes.push(index);
		}
	}
	for (const open of opens) {
		for (const close of closes) {
			if (close <= open) {
				continue;
			}
			if (close - open > MAX_LABEL_LENGTH + 1) {
				break;
			}
			const label = text.slice(open + 1, close);
			keys.add(`link:${normalizeLabel(label)}`);
			if (label.startsWith("^")) {
				keys.add(`footnote:${normalizeLabel(label.slice(1))}`);
			}
		}
	}
	return keys;
}

/** A node as the definition walk sees it. */
interface Visited {
	type: string;
	label?: string | null;
	children?: Visited[];
}

function visit(node: Visited, each: (node: Visited) => void): void {
	each(node);
	for (const child of node.children ?? []) {
		visit(child, each);
	}
}

function definitionOf(
	kind: BlockDefinition["kind"],
	label: string,
): BlockDefinition {
	return { kind, label, key: `${kind}:${normalizeLabel(label)}` };
}

/** The definitions of a block's tree, at any depth. */
function definitionsOf(tree: Root): BlockDefinition[] {
	const found: BlockDefinition[] = [];
	visit(tree as unknown as Visited, (node) => {
		if (node.type === "definition") {
			found.push(definitionOf("link", node.label as string));
		} else if (node.type === "footnoteDefinition") {
			found.push(definitionOf("footnote", node.label as string));
		}
	});
	return found;
}

/**
 * The definitions of the other blocks that a block's text could refer to, one per key, in the
 * order of the blocks. Only these are given to the block's parse, so an edit to a definition
 * re-parses the blocks that use its label and no others.
 */
function standInsFor(
	text: string,
	definitions: readonly BlockDefinition[],
): BlockDefinition[] {
	const wanted = referenceKeys(text);
	const found = new Map<string, BlockDefinition>();
	for (const definition of definitions) {
		if (wanted.has(definition.key) && !found.has(definition.key)) {
			found.set(definition.key, definition);
		}
	}
	return [...found.values()];
}

/** A position as the tree holds it. */
interface Point {
	line: number;
	column: number;
	offset: number;
}

/** A node with positions, as the shift walks it. Every node of a parse has a position. */
interface Positioned {
	position: { start: Point; end: Point };
	children?: Positioned[];
	/** The body offset of a block node (see fences.ts), which moves with the positions. */
	bodyOffset?: number;
}

/**
 * Removes the stand-in definitions from a tree parsed with them, and moves the positions after
 * them back. The stand-ins occupy `length` characters and `lines` line endings starting at `from`.
 */
function withoutStandIns(
	tree: Root,
	from: number,
	length: number,
	lines: number,
): Root {
	const end = from + length;
	const root = tree as unknown as Positioned;
	root.children = (root.children as Positioned[]).filter(
		(node) =>
			!(node.position.start.offset >= from && node.position.end.offset <= end),
	);
	const shift = (point: Point) => {
		if (point.offset >= end) {
			point.offset -= length;
			point.line -= lines;
		}
	};
	const walk = (node: Positioned) => {
		shift(node.position.start);
		shift(node.position.end);
		if (typeof node.bodyOffset === "number" && node.bodyOffset >= end) {
			node.bodyOffset -= length;
		}
		for (const child of node.children ?? []) {
			walk(child);
		}
	};
	walk(root);
	return tree;
}

/** The line that ends the stand-in definitions (see `parseWithStandIns`). */
const STAND_IN_END = "<!---->";

/**
 * Parses a block's text with stand-in definitions for the labels of other blocks. The stand-ins
 * go after the front matter (a block 0 that opens with one), so the front matter stays first; they
 * are removed from the result and the positions after them are moved back.
 */
function parseWithStandIns(
	text: string,
	standIns: readonly BlockDefinition[],
	options: ParseOptions,
): Root {
	if (standIns.length === 0) {
		return parse(text, options);
	}
	const at = frontMatterEnd(text);
	const head = text.slice(0, at);
	const block = standIns
		.map(
			(definition) =>
				`${definition.kind === "footnote" ? "[^" : "["}${definition.label}]: #\n`,
		)
		.join("");
	// A footnote definition takes indented lines after a blank line too, so the stand-ins end with a
	// one-line comment at column 0 (a complete HTML block), which closes any of them.
	const inserted = `${block}\n${STAND_IN_END}\n\n`;
	const lines = inserted.split("\n").length - 1;
	const tree = parse(head + inserted + text.slice(at), options);
	return withoutStandIns(tree, at, inserted.length, lines);
}

/**
 * Parses a text block by block (the split path). The blocks are the splitter's; each
 * block's parse is kept in the cache, which holds one entry per distinct block text of the text,
 * and a block is parsed again only when it is not cached or when a definition it refers to
 * changed. The combined tree (`combine`) equals `parse` of the same text.
 */
export function parseBlocks(
	text: string,
	options: BlockParseOptions = {},
): SplitParse {
	const statuses = options.statuses ?? CORE_STATUSES;
	const inlineTriggers = options.inlineTriggers ?? [];
	const cache = options.cache;
	cache?.setFingerprint(
		parserFingerprint(statuses, inlineTriggers, options.blocks?.fingerprint),
	);

	const starts = splitStarts(text);
	const texts = starts.map((start, index) =>
		text.slice(start, starts[index + 1] ?? text.length),
	);
	const entries: (BlockParse | undefined)[] = texts.map((blockText) =>
		cache?.get(blockText),
	);

	/** The definitions of every other block that has a parse. */
	const othersOf = (index: number): BlockDefinition[] =>
		entries.flatMap((entry, other) =>
			other === index || entry === undefined ? [] : [...entry.definitions],
		);

	const parseBlock = (index: number) => {
		const blockText = texts[index] as string;
		const standIns = standInsFor(blockText, othersOf(index));
		options.onParse?.(blockText);
		const tree = parseWithStandIns(blockText, standIns, {
			statuses,
			inlineTriggers,
			blocks: options.blocks,
		});
		entries[index] = {
			tree,
			definitions: definitionsOf(tree),
			standIns: standIns.map((definition) => definition.key).join("\n"),
		};
	};

	// Blocks without an entry are parsed first, then every block whose stand-ins no longer match
	// the definitions of the others (a definition it refers to was added, removed or renamed).
	texts.forEach((blockText, index) => {
		if (entries[index] === undefined) {
			const same = texts.indexOf(blockText);
			const earlier = entries[same];
			if (same < index && earlier !== undefined) {
				entries[index] = earlier;
			} else {
				parseBlock(index);
			}
		}
	});
	texts.forEach((_, index) => {
		const standIns = standInsFor(texts[index] as string, othersOf(index));
		const wanted = standIns.map((definition) => definition.key).join("\n");
		if ((entries[index] as BlockParse).standIns !== wanted) {
			parseBlock(index);
		}
	});

	if (cache !== undefined) {
		texts.forEach((blockText, index) => {
			cache.set(blockText, entries[index] as BlockParse);
		});
		cache.retain(texts);
	}
	return {
		text,
		blocks: starts.map((start, index) => ({
			start,
			...(entries[index] as BlockParse),
		})),
	};
}
