/*
 * Internal parts of a protocol: the scopes that only readers with internal access may read, and the
 * access of every node of a tree. The marks come from three forms (see the document format): a
 * heading with the `internal` flag, a list item or task line with the flag, and an `internal` fence.
 *
 * - A heading scope is the heading and everything up to the next heading of the same or a higher
 *   level, in the same container. A list item scope is the item and its children.
 * - An `internal` fence is internal, except a placeholder: a fence without a body whose front matter
 *   holds at most a valid `title`. The public version consists of placeholders, and their title is
 *   public by definition, so a placeholder is public and redaction is idempotent.
 * - Fail closed: a malformed group that holds the bare word `internal` marks its line internal, and
 *   an `internal` fence with an invalid front matter is internal.
 *
 * `markAccess` sets `access` on every node. It runs at the end of each parse, and again on a combined
 * tree, so that a scope starting in one block covers the blocks it spans. `redactInternal` (access.ts)
 * uses the same marks.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type { Root } from "mdast";
import * as v from "valibot";
import {
	type BlockTable,
	type BodyDiagnostic,
	readFrontMatter,
	splitBlockContent,
} from "./fences.ts";
import type { Registration } from "./registry.ts";
import { isSuppressionNode, type Loose } from "./suppression-comment.ts";

/** The access of a node: public, or internal (readable only with internal access). */
export type Access = "public" | "internal";

/** The fence type core reserves for internal parts. */
export const INTERNAL_LANG = "internal";

/** The longest public title, in characters (code points). */
export const TITLE_LIMIT = 200;

/**
 * The public title: plain text of at most `TITLE_LIMIT` characters on one line. The attribute form and
 * the fence's front matter both take it.
 */
export const titleSchema = v.pipe(
	v.string(),
	v.check(
		(text) => [...text].length <= TITLE_LIMIT,
		`a title has at most ${TITLE_LIMIT} characters`,
	),
	v.check((text) => !/[\r\n]/.test(text), "a title is on one line"),
);

/** The front matter of an `internal` fence: a title and nothing else. */
const internalFenceSchema = v.strictObject({
	title: v.optional(titleSchema),
});

/** The registration core makes for the `internal` fence. Its body is Markdown, as any part of a protocol. */
export const CORE_INTERNAL_BLOCK: Registration = {
	pluginId: "core",
	contribution: {
		lang: INTERNAL_LANG,
		bare: "markdown",
		body: "markdown",
		schema: internalFenceSchema,
	},
};

/** The block types core reads by itself: the reserved `internal` fence. Plugins may not claim its name. */
export const CORE_BLOCK_TABLE: BlockTable = {
	find: (name) => (name === INTERNAL_LANG ? CORE_INTERNAL_BLOCK : undefined),
	fingerprint: JSON.stringify([
		["core", INTERNAL_LANG, [], "markdown", "markdown"],
	]),
};

/**
 * A node as the marks read it: its type, depth, children, the attributes of its trailing block and
 * the fields of an `internal` fence.
 */
export interface Marked {
	readonly type: string;
	readonly position?: {
		readonly start: { readonly offset?: number };
		readonly end: { readonly offset?: number };
	};
	access?: Access;
	/** An `internal` code fence whose closing line is not in the text: it runs to the end (set by `markUnclosedFences`). */
	unclosed?: boolean;
	depth?: number;
	children?: Marked[];
	attributes?: { id?: string; values: Record<string, string>; flags: string[] };
	malformed?: { internal: boolean };
	lang?: string;
	body?: string;
	frontMatter?: { readonly data: unknown; readonly error?: string };
	readonly value?: string;
	readonly diagnostics?: BodyDiagnostic[];
}

/** A node with the `internal` mark (its flag or a malformed group that names it) on its own line. */
function flagged(node: Marked): boolean {
	return (
		node.attributes?.flags.includes("internal") === true ||
		node.malformed?.internal === true
	);
}

/**
 * Whether the content of an `internal` fence is a placeholder: no body, no front-matter error, and a
 * front matter whose only key is a `title` that is a valid public title. A placeholder shows nothing
 * but its public title, so it is public; anything else in the fence makes it internal.
 */
function isPlaceholderContent(
	data: unknown,
	error: string | undefined,
	bodyEmpty: boolean,
): boolean {
	if (error !== undefined || !bodyEmpty) {
		return false;
	}
	return Object.entries(data as Record<string, unknown>).every(
		([key, value]) =>
			key === "title" && v.safeParse(titleSchema, value).success,
	);
}

/** Whether a block is a placeholder (see `isPlaceholderContent`). */
export function isPlaceholder(block: Marked): boolean {
	// A markdown body (the core type's) always has its children; the body is kept only for raw types.
	const bodyEmpty = (block.children as Marked[]).length === 0;
	return isPlaceholderContent(
		block.frontMatter?.data,
		block.frontMatter?.error,
		bodyEmpty,
	);
}

/**
 * The front matter and body of a fence's content, read as a block of the `internal` type. Used for a
 * fence that is not a block (inside a list item or a block quote), which stays code but is still an
 * internal part.
 */
function codeFrontMatter(value: string): {
	data: unknown;
	error: string | undefined;
	bodyEmpty: boolean;
} {
	const split = splitBlockContent(value, "markdown");
	const front = readFrontMatter(split.frontMatter.source);
	return {
		data: front.data,
		error: split.frontMatter.error ?? front.error,
		bodyEmpty: split.body.trim() === "",
	};
}

/** Whether a nested `internal` fence (code, not a block) is a placeholder. */
function isPlaceholderCode(node: Marked): boolean {
	const front = codeFrontMatter(node.value as string);
	return isPlaceholderContent(front.data, front.error, front.bodyEmpty);
}

/**
 * Whether a node starts a scope of its own: a flagged heading or item, or an `internal` fence that is
 * not a placeholder. A nested `internal` fence is code, but it is a part all the same, so it counts
 * too (fail closed).
 */
export function startsScope(node: Marked): boolean {
	if (node.type === "heading" || node.type === "listItem") {
		return flagged(node);
	}
	if (node.type === "block") {
		return node.lang === INTERNAL_LANG && !isPlaceholder(node);
	}
	if (node.type === "code") {
		return (
			node.lang === INTERNAL_LANG &&
			(node.unclosed === true || !isPlaceholderCode(node))
		);
	}
	return false;
}

/** Whether a node starts a heading scope, which runs over the siblings that follow it. */
function startsHeadingScope(node: Marked): boolean {
	return node.type === "heading" && flagged(node);
}

/**
 * The index one past the last sibling of a heading scope: the next heading of the same or a higher
 * level, or the end of the siblings.
 */
export function headingScopeEnd(
	siblings: readonly Marked[],
	index: number,
): number {
	const depth = (siblings[index] as Marked).depth as number;
	for (let next = index + 1; next < siblings.length; next++) {
		const node = siblings[next] as Marked;
		if (node.type === "heading" && (node.depth as number) <= depth) {
			return next;
		}
	}
	return siblings.length;
}

/**
 * The walk of one marking: whether an unclosed internal fence has been seen. Every node after it, in
 * document order, is internal: an unclosed fence runs to the end (fail closed).
 */
interface MarkState {
	open: boolean;
}

/** The offset of a node's first character in the text. Every node of a parse has a position. */
function startOffset(node: Marked): number {
	return node.position?.start.offset as number;
}

/** The offset just after a node's last character in the text. */
function endOffset(node: Marked): number {
	return node.position?.end.offset as number;
}

/** Sets the access of a node and everything below it. */
function setAccess(node: Marked, access: Access, state: MarkState): void {
	const effective: Access = state.open ? "internal" : access;
	node.access = effective;
	if (node.type === "code" && node.unclosed === true) {
		state.open = true;
	}
	markSiblings(node.children ?? [], effective, state);
}

/** Sets the access of siblings: a heading scope inside them keeps its extent, and a scope starts a new one. */
function markSiblings(
	siblings: readonly Marked[],
	inherited: Access,
	state: MarkState,
): void {
	for (let index = 0; index < siblings.length; index++) {
		const node = siblings[index] as Marked;
		if (startsHeadingScope(node)) {
			const end = headingScopeEnd(siblings, index);
			for (let at = index; at < end; at++) {
				setAccess(siblings[at] as Marked, "internal", state);
			}
			index = end - 1;
			continue;
		}
		setAccess(
			node,
			startsScope(node) || inherited === "internal" ? "internal" : "public",
			state,
		);
	}
}

/**
 * Sets `access` on every node of a tree, from the scopes it holds. Idempotent: a second call changes
 * nothing. Returns the same tree.
 */
export function markAccess(tree: Root): Root {
	markSiblings(tree.children as unknown as Marked[], "public", { open: false });
	return tree;
}

/**
 * Flags the `internal` code fences whose closing line is not in the text. A fence inside a list item
 * or a block quote ends with its container: when the lines after it are not indented or quoted
 * enough, the fence is cut short and its content falls outside the node. Its source is the text the
 * node covers, so a fence is closed when that source has a closing line of the same character and at
 * least the same length as the opening one. Sets `unclosed` on the nodes; returns the same tree.
 */
export function markUnclosedFences(tree: Root, text: string): Root {
	const visit = (node: Marked): void => {
		if (node.type === "code" && node.lang === INTERNAL_LANG) {
			const source = text.slice(startOffset(node), endOffset(node));
			node.unclosed = !isClosedFence(source);
		}
		for (const child of node.children ?? []) {
			visit(child);
		}
	};
	visit(tree as unknown as Marked);
	return tree;
}

/** Whether the source of a fenced code node has its closing line (container markers allowed). */
function isClosedFence(source: string): boolean {
	const lines = source.split(/\r\n|\r|\n/);
	const opening = /^[ \t>]*(`{3,}|~{3,})/.exec(lines[0] as string);
	const closing = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/.exec(lines.at(-1) as string);
	return (
		lines.length >= 2 &&
		opening !== null &&
		closing !== null &&
		(closing[1] as string)[0] === (opening[1] as string)[0] &&
		(closing[1] as string).length >= (opening[1] as string).length
	);
}

/** The offset of the first unclosed internal fence in document order, if there is one. */
export function firstUnclosedOffset(tree: Root): number | undefined {
	let first: number | undefined;
	const visit = (node: Marked): void => {
		if (node.unclosed === true && first === undefined) {
			first = startOffset(node);
		}
		for (const child of node.children ?? []) {
			visit(child);
		}
	};
	visit(tree as unknown as Marked);
	return first;
}

/** The outermost scopes of a tree, in document order: a span from its first node to its last one (the same node for most). */
export interface ScopeSpan {
	readonly first: Marked;
	readonly last: Marked;
}

/** Collects the outermost internal spans below `siblings`. Internal nodes are not descended into. */
function collectSpans(siblings: readonly Marked[], out: ScopeSpan[]): void {
	for (let index = 0; index < siblings.length; index++) {
		const node = siblings[index] as Marked;
		if (node.access !== "internal") {
			collectSpans(node.children ?? [], out);
			continue;
		}
		if (startsHeadingScope(node)) {
			const end = headingScopeEnd(siblings, index);
			out.push({ first: node, last: siblings[end - 1] as Marked });
			index = end - 1;
		} else {
			out.push({ first: node, last: node });
		}
	}
}

/** The outermost internal spans of a marked tree, in document order. */
export function outermostScopes(tree: Root): ScopeSpan[] {
	const out: ScopeSpan[] = [];
	collectSpans(tree.children as unknown as Marked[], out);
	return out;
}

/** Whether any node of the tree is internal. */
export function hasInternal(tree: Root): boolean {
	return outermostScopes(tree).length > 0;
}

/** The plain text of a node: its text values, in order. */
export function plainTextOf(node: Marked): string {
	if (isSuppressionNode(node as unknown as Loose)) {
		return "";
	}
	return node.value ?? (node.children ?? []).map(plainTextOf).join("");
}

/**
 * The public title of a scope: the `title` attribute or front-matter key when it is set, else, for a
 * heading, its text. Undefined for a list item or an `internal` fence without a title.
 */
export function publicTitleOf(node: Marked): string | undefined {
	if (node.type === "block" || node.type === "code") {
		const data =
			node.type === "block"
				? node.frontMatter?.data
				: codeFrontMatter(node.value as string).data;
		const title = (data as Record<string, unknown> | undefined)?.title;
		return typeof title === "string" && title !== "" ? title : undefined;
	}
	const title = node.attributes?.values.title;
	if (title !== undefined && title !== "") {
		return title;
	}
	// A malformed brace group of an internal heading is not a title: its text may hold internal words.
	if (node.type === "heading" && node.malformed?.internal !== true) {
		const text = plainTextOf(node).trim();
		return text === "" ? undefined : text;
	}
	return undefined;
}

/** The agenda entries of a tree: one per level-2 heading, with its public title and whether it is internal. */
export interface AgendaFlags {
	readonly title: string;
	readonly internal: boolean;
}

/** The agenda of a marked tree: its level-2 headings, with the public title that is safe to show. */
export function agendaFlags(tree: Root): AgendaFlags[] {
	return (tree.children as unknown as Marked[])
		.filter((node) => node.type === "heading" && node.depth === 2)
		.map((node) => ({
			title: publicTitleOf(node) ?? "",
			internal: node.access === "internal",
		}));
}

/**
 * The scopes that are redundant: an internal marker inside a scope that already covers its text.
 * Returns the nodes that carry the marker, in document order.
 */
export function redundantMarkers(tree: Root): Marked[] {
	const out: Marked[] = [];
	collectRedundant(tree.children as unknown as Marked[], false, out);
	return out;
}

/** Collects the markers below `siblings` that a covering scope already holds. */
function collectRedundant(
	siblings: readonly Marked[],
	covered: boolean,
	out: Marked[],
): void {
	for (let index = 0; index < siblings.length; index++) {
		const node = siblings[index] as Marked;
		if (startsHeadingScope(node)) {
			if (covered) {
				out.push(node);
			}
			const end = headingScopeEnd(siblings, index);
			collectRedundant(siblings.slice(index + 1, end), true, out);
			index = end - 1;
		} else if (startsScope(node)) {
			if (covered) {
				out.push(node);
			}
			collectRedundant(node.children ?? [], true, out);
		} else {
			collectRedundant(node.children ?? [], covered, out);
		}
	}
}
