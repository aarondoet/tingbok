/*
 * The serializer of the document format: the canonical Markdown text of a tree.
 *
 * Two rules make it lossless for editing:
 *
 * - **Verbatim regions.** A top-level node, or a node of a block body, that still carries the source
 *   position it was parsed with is copied from `source` byte for byte. An edit that changes a node
 *   (or any node below it) must drop the position of the changed node and of its ancestors, so that
 *   nothing stale is copied. The separators between copied nodes are copied too when they are blank.
 * - **Canonical rendering.** Every other node is written in the canonical form: `remark-stringify`
 *   for the Markdown, the `yaml` Document for front matter (keeping comments and key order), the
 *   short block form where it is unambiguous (or strict, when asked for it), and a fence longer
 *   than any fence line inside it. Task lines get their checkbox character and attribute block; an
 *   edited task that no longer fits on one line is written as a `todo` fence, where that type exists.
 *
 * The output uses `\n` line endings for what it writes; copied regions keep theirs.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals beyond the processor built once.
 */
import type { ListItem, Root } from "mdast";
import remarkStringify from "remark-stringify";
import { unified } from "unified";
import { Document } from "yaml";
import type { BlockNode } from "./fences.ts";
import { UNCLOSED_FRONT_MATTER } from "./fences.ts";
import type { SyntaxRegistry } from "./registry.ts";
import { documentExtensions, documentHandlers } from "./to-markdown.ts";
import { spaceSuppressionComments } from "./suppression.ts";
import { fitsOnLine, taskLineHandlers, withTaskMarkers } from "./taskline.ts";

/** The block form: `short` where it is unambiguous (the default), or `strict` always. */
export type BlockForm = "short" | "strict";

/** What the serializer takes from the registry: the statuses and the block types it writes. */
export type SerializeRegistry = Pick<SyntaxRegistry, "statuses" | "blockFor">;

export interface SerializeOptions {
	/** The text the tree was parsed from. Nodes that keep their position are copied from it. */
	readonly source?: string;
	/** `short` writes the short form wherever it is unambiguous; `strict` always writes the front matter form. */
	readonly blockForm?: BlockForm;
}

/** A node as the serializer reads it: its type, source position and the fields it writes. */
interface Node {
	type: string;
	position?: { start: { offset?: number }; end: { offset?: number } };
	value?: string;
	children?: Node[];
}

/** A source range: the offsets of a node in `source`. */
interface Span {
	readonly start: number;
	readonly end: number;
}

/**
 * A written piece of a sequence: its text, the source range it was copied from (if copied), and the
 * source range it occupies (if it has one, copied or rewritten), which decides the blank text
 * between it and its neighbours.
 */
interface Piece {
	readonly text: string;
	readonly span?: Span;
	readonly located?: Span;
}

interface Context {
	readonly registry: SerializeRegistry;
	readonly source: string | undefined;
	readonly blockForm: BlockForm;
}

/** The rule line that starts a strict block's front matter, and that a short block must not begin with. */
const DELIMITER = "---";

/** The block type a task is written as when it does not fit on a line (`builtin:todos` declares it). */
const TASK_FENCE = "todo";

/** The keys of a task's attribute block that a `todo` fence holds as lists. */
const LIST_KEYS = new Set(["assignees", "tags"]);

/** The YAML layout of the canonical form: flow collections unpadded, no folding of long values. */
export const YAML_LAYOUT = {
	flowCollectionPadding: false,
	lineWidth: 0,
} as const;

/** The processor for Markdown runs, built once. Task lines and the document's nodes have handlers. */
const markdown = unified()
	.use(remarkStringify, {
		bullet: "-",
		handlers: { ...taskLineHandlers, ...documentHandlers },
	})
	.data("toMarkdownExtensions", documentExtensions);

/**
 * Writes a tree as its canonical text. Options: `source` (the text the tree was parsed from, for the
 * verbatim regions) and `blockForm`. Never throws for a tree the parser made.
 */
export function serialize(
	tree: Root,
	registry: SerializeRegistry,
	options: SerializeOptions = {},
): string {
	const ctx: Context = {
		registry,
		source: options.source,
		blockForm: options.blockForm ?? "short",
	};
	const nodes = tree.children as unknown as Node[];
	const body = renderSequence(nodes, ctx);
	if (body === "") {
		return "";
	}
	const first = nodes[0] as Node;
	const last = nodes[nodes.length - 1] as Node;
	const lead = leadingGap(first, ctx);
	const tail = trailingGap(last, ctx);
	return withNewline(`${lead}${body}${tail}`);
}

/** Ends a non-empty text with exactly one line break. */
function withNewline(text: string): string {
	return text === "" || text.endsWith("\n") ? text : `${text}\n`;
}

/** The source range of a node, when it can be copied: its position is inside the source and it is not rewritten. */
function verbatimSpan(node: Node, ctx: Context): Span | undefined {
	return isRewritten(node) ? undefined : locatedSpan(node, ctx);
}

/** Whether an edit rewrote the node: it is written canonically, but its position still locates it. */
function isRewritten(node: Node): boolean {
	return (node as { rewritten?: boolean }).rewritten === true;
}

/** The source range of a node: its position is inside the source, whether or not it is copied. */
function locatedSpan(node: Node, ctx: Context): Span | undefined {
	const source = ctx.source;
	const start = node.position?.start.offset;
	const end = node.position?.end.offset;
	if (
		source === undefined ||
		typeof start !== "number" ||
		typeof end !== "number" ||
		start < 0 ||
		end < start ||
		end > source.length
	) {
		return undefined;
	}
	return { start, end };
}

/** Whether a gap between two nodes is blank, so it can be copied from the source. */
function isBlank(text: string): boolean {
	return /^\s*$/.test(text);
}

/** The text before the first node: copied from the source when it is blank and the node is copied. */
function leadingGap(first: Node, ctx: Context): string {
	const span = locatedSpan(first, ctx);
	if (span === undefined || ctx.source === undefined) {
		return "";
	}
	const gap = ctx.source.slice(0, span.start);
	return isBlank(gap) ? gap : "";
}

/** The text after the last node: copied from the source when it is blank and the node is copied. */
function trailingGap(last: Node, ctx: Context): string {
	const span = locatedSpan(last, ctx);
	if (span === undefined || ctx.source === undefined) {
		return "";
	}
	const gap = ctx.source.slice(span.end);
	return isBlank(gap) ? gap : "";
}

/**
 * Writes a sequence of sibling nodes. Nodes that can be copied are copied, runs of other Markdown
 * nodes are written together by `remark-stringify`, block nodes by their own writer. Consecutive
 * copied nodes keep the blank text between them when that text is blank.
 */
function renderSequence(nodes: readonly Node[], ctx: Context): string {
	const pieces: Piece[] = [];
	let run: Node[] = [];
	const flush = (): void => {
		if (run.length > 0) {
			pieces.push({ text: renderRun(run, ctx) });
			run = [];
		}
	};
	for (const node of nodes.flatMap((entry) => fencedTasks(entry, ctx))) {
		const span = verbatimSpan(node, ctx);
		if (span !== undefined) {
			flush();
			pieces.push({
				text: (ctx.source as string).slice(span.start, span.end),
				span,
				located: span,
			});
		} else if (node.type === "block") {
			flush();
			pieces.push({
				text: renderBlock(node as unknown as BlockNode, ctx),
				located: locatedSpan(node, ctx),
			});
		} else if (node.type === "yaml") {
			flush();
			pieces.push({
				text: frontMatterFence(node.value as string),
				located: locatedSpan(node, ctx),
			});
		} else if (node.type === "raw") {
			flush();
			pieces.push({ text: node.value as string });
		} else {
			run.push(node);
		}
	}
	flush();
	let out = "";
	pieces.forEach((piece, index) => {
		if (index > 0) {
			out += gapBetween(pieces[index - 1] as Piece, piece, ctx);
		}
		out += piece.text;
	});
	return out;
}

/**
 * A list that is written anew, split around the tasks in it that need a `todo` fence; any other node as it
 * is. Only an edited task moves: one that kept its position is left as written.
 */
function fencedTasks(node: Node, ctx: Context): Node[] {
	if (
		node.type !== "list" ||
		verbatimSpan(node, ctx) !== undefined ||
		ctx.registry.blockFor(TASK_FENCE) === undefined
	) {
		return [node];
	}
	const items = node.children as Node[];
	const moves = items.map((item) => needsFence(item, ctx));
	if (!moves.includes(true)) {
		return [node];
	}
	const list = node as Node & { ordered?: boolean; start?: number | null };
	const out: Node[] = [];
	let kept: Node[] = [];
	const flush = (end: number): void => {
		if (kept.length === 0) {
			return;
		}
		// A part of an ordered list keeps the numbers its items had.
		const start =
			list.ordered === true ? (list.start ?? 1) + end - kept.length : null;
		out.push({ ...list, position: undefined, children: kept, start } as Node);
		kept = [];
	};
	items.forEach((item, index) => {
		if (moves[index]) {
			flush(index);
			out.push(taskFence(item as unknown as ListItem));
		} else {
			kept.push(item);
		}
	});
	flush(items.length);
	return out;
}

/**
 * Whether a list item is an edited task that cannot stay a line. A task with a flag stays where it is: a
 * fence would not carry `internal`, and its text must not become public.
 */
function needsFence(node: Node, ctx: Context): boolean {
	const item = node as unknown as ListItem;
	return (
		item.status !== undefined &&
		(item.attributes?.flags ?? []).length === 0 &&
		verbatimSpan(node, ctx) === undefined &&
		!fitsOnLine(item)
	);
}

/** A task as a `todo` block: its status and attributes in the front matter, its content as the body. */
function taskFence(item: ListItem): Node {
	const data: Record<string, unknown> = {
		...(item.attributes?.id === undefined ? {} : { id: item.attributes.id }),
		status: item.status,
	};
	for (const [key, value] of Object.entries(item.attributes?.values ?? {})) {
		data[key] = LIST_KEYS.has(key) ? value.split(",") : value;
	}
	const block = {
		type: "block",
		lang: TASK_FENCE,
		frontMatter: { data, document: new Document(data) },
		// The content leaves its list, so none of it can be copied with the list's indentation.
		children: structuredClone(item.children).map(unplaced),
	};
	return block as unknown as Node;
}

/** A node and everything below it without source positions. */
function unplaced<T>(node: T): T {
	const copy = { ...(node as Node) };
	delete copy.position;
	if (copy.children !== undefined) {
		copy.children = copy.children.map(unplaced);
	}
	return copy as T;
}

/** The separator between two written pieces: the source's blank text, or a blank line. */
function gapBetween(prev: Piece, next: Piece, ctx: Context): string {
	if (prev.located !== undefined && next.located !== undefined && ctx.source) {
		// A piece moved before its predecessor in the source has no gap to copy, so it gets a blank line.
		if (next.located.start >= prev.located.end) {
			const gap = ctx.source.slice(prev.located.end, next.located.start);
			if (isBlank(gap)) {
				return gap;
			}
		}
	}
	return "\n\n";
}

/** Writes a run of Markdown nodes with `remark-stringify`, without its trailing line break. */
function renderRun(nodes: readonly Node[], ctx: Context): string {
	const root = { type: "root", children: nodes } as unknown as Root;
	const text = markdown.stringify(
		spaceSuppressionComments(withTaskMarkers(root, ctx.registry.statuses)),
	);
	return String(text).replace(/\n+$/, "");
}

/** The front matter of a document, written as a `yaml` node is: a `---` fence around its value. */
function frontMatterFence(value: string): string {
	return value === ""
		? `${DELIMITER}\n${DELIMITER}`
		: `${DELIMITER}\n${withNewline(value)}${DELIMITER}`;
}

/** The first line of a text, without its line ending. */
function firstLine(text: string): string {
	return (text.split(/\r?\n/)[0] as string).trimEnd();
}

/**
 * The fence for a content: longer than every backtick run that starts a line of the content, so
 * that no line inside can close it (CommonMark), and never shorter than three.
 */
export function fenceFor(content: string): string {
	let longest = 2;
	for (const line of content.split("\n")) {
		const run = /^ {0,3}(`{3,})/.exec(line);
		if (run !== null) {
			longest = Math.max(longest, (run[1] as string).length);
		}
	}
	return "`".repeat(longest + 1);
}

/** A block written as a fence around its content, with no trailing line break. */
function fenced(lang: string, content: string): string {
	const fence = fenceFor(content);
	return `${fence}${lang}\n${withNewline(content)}${fence}`;
}

/** The strict content: a `---` front matter (empty when there is none) and the body. */
function strictContent(frontMatter: string, body: string): string {
	return `${DELIMITER}\n${withNewline(frontMatter)}${DELIMITER}\n${withNewline(body)}`;
}

/**
 * Writes a block: its front matter from the YAML Document (comments and key order kept), its body
 * (Markdown, or the raw text of a `body: "text"` type) and the form the type allows. A block whose
 * front matter could not be read keeps its text: strict, with the front matter as written.
 */
function renderBlock(block: BlockNode, ctx: Context): string {
	const bare =
		ctx.registry.blockFor(block.lang)?.contribution.bare ?? "markdown";
	const body = block.body ?? renderSequence(block.children ?? [], ctx);
	const { frontMatter } = block;
	if (frontMatter.error !== undefined) {
		const content =
			frontMatter.error === UNCLOSED_FRONT_MATTER
				? `${DELIMITER}\n${withNewline(frontMatter.source)}`
				: strictContent(frontMatter.source, body);
		return fenced(block.lang, content);
	}
	const data =
		frontMatter.document === undefined
			? ""
			: frontMatter.document.toString(YAML_LAYOUT);
	if (ctx.blockForm === "short") {
		if (bare === "yaml" && body === "" && firstLine(data) !== DELIMITER) {
			return fenced(block.lang, data);
		}
		if (bare !== "yaml" && data === "" && firstLine(body) !== DELIMITER) {
			return fenced(block.lang, body);
		}
	}
	return fenced(block.lang, strictContent(data, body));
}
