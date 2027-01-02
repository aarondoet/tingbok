/**
 * Task lines: a list item whose checkbox character or `status` attribute gives it a status
 * (the document format's task lines).
 *
 * The status registry lists the status characters with their identifiers. A task's status is
 * its identifier (`resolved`), the checkbox character is input sugar for it. `applyTaskLines` runs
 * after the micromark pass and before the inline tokens: it turns the character into the
 * identifier, reads the trailing `{…}` block (the lossless canonical form, which may carry the
 * status when the character is unknown), and reports the lines it cannot read. A line with both a
 * character and a `status` attribute takes the attribute. The `toMarkdown` side writes a task back
 * as a checkbox character when one is registered, and as a `status` attribute otherwise.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type {
	Heading,
	ListItem,
	Node as MdastNode,
	Nodes,
	Paragraph,
	Root,
	RootContent,
	Text,
} from "mdast";
import type { I18nKey } from "@tingbok/plugin-sdk";
import { coreRule } from "./rules.ts";
import type { BodyDiagnostic } from "./fences.ts";
import {
	type Attributes,
	findTrailingBlock,
	formatAttributes,
	isWritableValue,
	mentionsInternal,
} from "./attributes.ts";
import { type Line, isEscapedBrace, readTrailingBlock } from "./trailing.ts";
import {
	commentRunStart,
	insertBeforeComments,
	lastContent,
} from "./suppression.ts";
import { type Loose } from "./suppression-comment.ts";

/** One status of the registry: the checkbox character and the identifier it stands for. */
export interface StatusEntry {
	readonly char: string;
	readonly status: string;
	/** The text a plugin gives its status; core's statuses have core messages. */
	readonly label?: I18nKey;
	/** The icon a plugin gives its status: a name of the SDK's set, or path data. */
	readonly icon?: string;
}

/** The statuses of core: open, in progress, waiting, done and closed. */
export const CORE_STATUSES: readonly StatusEntry[] = [
	{ char: " ", status: "open" },
	{ char: "/", status: "in-progress" },
	{ char: "?", status: "waiting" },
	{ char: "x", status: "resolved" },
	{ char: "-", status: "cancelled" },
];

/** An identifier of a status: lowercase words joined by hyphens (`in-progress`). */
export const STATUS_NAME = /^[a-z][a-z0-9-]*$/;

declare module "mdast" {
	interface ListItem {
		/** The attributes of the trailing block of a line, without its `status`. */
		attributes?: Attributes;
		/** A trailing block that does not parse: its text and whether it marks an internal part. */
		malformed?: { group: string; internal: boolean };
		/** The diagnostics the parser found on this line (before lint). */
		diagnostics?: BodyDiagnostic[];
	}
	interface Heading {
		/** The attributes of the trailing block of the heading (`{internal title="…"}`). */
		attributes?: Attributes;
		/** A trailing block of the heading that does not parse (see `ListItem.malformed`). */
		malformed?: { group: string; internal: boolean };
		/** The diagnostics the parser found on the heading (before lint). */
		diagnostics?: BodyDiagnostic[];
	}
}

/** A checkbox character that is punctuation or a symbol, the only ones read as an unknown status. */
const SYMBOL = /^[\p{P}\p{S}]$/u;

/** A status-like marker at the start of a line: `[c]` and then a space or the end. */
const MARKER = /^\[(.)\](?=[ \t]|$)/u;

/** The diagnostic of a rule on a line (a list item or a heading), with the rule's level and message key. */
function diagnostic(
	item: ListItem | Heading,
	ruleId: string,
	inputs: Record<string, unknown>,
): BodyDiagnostic {
	const rule = coreRule(ruleId) as NonNullable<ReturnType<typeof coreRule>>;
	// The parser gives every node its source position; a line is always parsed, never built.
	const { start, end } = item.position as NonNullable<ListItem["position"]>;
	return {
		ruleId,
		level: rule.level,
		anchor: {
			startLine: start.line,
			endLine: end.line,
			offsets: { start: start.offset as number, end: end.offset as number },
		},
		message: { key: rule.message, inputs },
	};
}

/** The first paragraph of a list item, where its task line is. */
function leadParagraph(item: ListItem): Paragraph | undefined {
	const first = item.children[0];
	return first?.type === "paragraph" ? first : undefined;
}

/** The unknown checkbox character at the start of a line that has no status, if there is one. */
function unknownCharacter(paragraph: Paragraph): string | undefined {
	const lead = paragraph.children[0];
	if (lead?.type !== "text") {
		return undefined;
	}
	const char = MARKER.exec(lead.value)?.[1];
	return char !== undefined && SYMBOL.test(char) ? char : undefined;
}

/**
 * Reads the trailing block of a line (a list item's first paragraph or a heading) into the node and
 * removes it from the text when it parses. A malformed block stays as text and is recorded, with
 * the malformed-attributes diagnostic. A status attribute gives a list item its status, which makes
 * it a task line; a checkbox character keeps the status it gives unless the attribute overrides it.
 */
function readLine(
	node: ListItem | Heading,
	line: Line,
	source: string,
): BodyDiagnostic[] {
	const found = readTrailingBlock(line, source);
	if (found === undefined) {
		return [];
	}
	if (found.malformed !== undefined) {
		node.malformed = found.malformed;
		return [diagnostic(node, "core/malformed-attributes", {})];
	}
	const { status, ...values } = found.attributes.values;
	if (node.type === "listItem" && status !== undefined) {
		node.status = status;
		node.attributes = { ...found.attributes, values };
	} else {
		node.attributes = found.attributes;
	}
	if (found.hidden === undefined) {
		return [];
	}
	// An earlier group names internal: the line is internal, and its block still applies.
	node.malformed = found.hidden;
	return [diagnostic(node, "core/malformed-attributes", {})];
}

/**
 * Reads the task line of one list item in place. The character becomes the identifier; a line
 * without a status keeps its text unless its block gives it a status. Each pass sets the
 * diagnostics it finds, so a second pass changes nothing.
 */
function readItem(
	item: ListItem,
	byChar: ReadonlyMap<string, string>,
	source: string,
): void {
	const paragraph = leadParagraph(item);
	if (paragraph === undefined) {
		return;
	}
	const diagnostics: BodyDiagnostic[] = [];
	if (item.status !== undefined) {
		item.status = byChar.get(item.status) ?? item.status;
	} else {
		const char = unknownCharacter(paragraph);
		if (char !== undefined) {
			diagnostics.push(diagnostic(item, "core/unknown-status", { char }));
		}
	}
	diagnostics.push(...readLine(item, paragraph, source));
	diagnostics.push(...readLaterParagraphs(item, source));
	if (diagnostics.length > 0) {
		item.diagnostics = diagnostics;
	}
}

/**
 * A trailing group of a later paragraph of a list item is not the item's block, so it stays text.
 * When it names `internal` (unescaped), the item is internal too: the item is marked malformed and
 * reported, unless its first line already is. Fail closed, so the content of a later paragraph is
 * never public because its marker sits in the wrong place.
 */
function readLaterParagraphs(item: ListItem, source: string): BodyDiagnostic[] {
	if (item.malformed?.internal === true) {
		return [];
	}
	for (const child of item.children.slice(1)) {
		const children =
			child.type === "paragraph" ? (child.children as unknown as Loose[]) : [];
		const last = lastContent(children);
		if (child.type !== "paragraph" || last?.type !== "text") {
			continue;
		}
		const text = last as unknown as Text;
		const value = text.value.trimEnd();
		const found = findTrailingBlock(value);
		if (
			found === undefined ||
			!mentionsInternal(found.group) ||
			isEscapedBrace(text, found.start, source)
		) {
			continue;
		}
		const reported = item.malformed !== undefined;
		item.malformed = { group: found.group, internal: true };
		return reported ? [] : [diagnostic(item, "core/malformed-attributes", {})];
	}
	return [];
}

/** Visits the lines of a tree that carry a trailing block: list items and headings, nested ones included. */
function visit(
	node: Nodes | RootContent,
	byChar: ReadonlyMap<string, string>,
	source: string,
) {
	if (node.type === "listItem") {
		readItem(node, byChar, source);
	}
	if (node.type === "heading") {
		const diagnostics = readLine(node, node, source);
		if (diagnostics.length > 0) {
			node.diagnostics = diagnostics;
		}
	}
	if ("children" in node) {
		for (const child of node.children as Nodes[]) {
			visit(child, byChar, source);
		}
	}
}

/**
 * Reads the trailing blocks of a parsed tree in place: maps the task characters to their
 * identifiers, reads the blocks of list items and headings and attaches the diagnostics. `source` is
 * the text the tree was parsed from (an escaped brace is read from it). Run it before the inline
 * tokens, which would otherwise split the `#id` of a block.
 */
export function applyTaskLines(
	tree: Root,
	statuses: readonly StatusEntry[],
	source: string,
): Root {
	const byChar = new Map(statuses.map((entry) => [entry.char, entry.status]));
	visit(tree, byChar, source);
	return tree;
}

/** A piece of a task line's paragraph that the serializer writes: its checkbox marker or its block. */
interface TaskText extends MdastNode {
	value: string;
}

declare module "mdast" {
	interface PhrasingContentMap {
		taskMarker: TaskText & { type: "taskMarker" };
		taskAttributes: TaskText & { type: "taskAttributes" };
		taskEscape: TaskText & { type: "taskEscape" };
	}
	// Listed as root content too, so that `Nodes` (what the handlers take) includes them.
	interface RootContentMap {
		taskMarker: TaskText & { type: "taskMarker" };
		taskAttributes: TaskText & { type: "taskAttributes" };
		taskEscape: TaskText & { type: "taskEscape" };
	}
}

/**
 * The serializer's view of a task line: the paragraph gets a marker node (`[c] `) and a block node
 * (` {…}`) so that the default list and paragraph handlers write the line. A status without a
 * registered character is written as a `status` attribute, so the line stays readable.
 * `withTaskMarkers` returns a copy; the tree is not changed.
 */
export function withTaskMarkers(
	tree: Root,
	statuses: readonly StatusEntry[],
): Root {
	const charOf = new Map(statuses.map((entry) => [entry.status, entry.char]));
	const copy = structuredClone(tree);
	markTasks(copy, charOf);
	return copy;
}

/**
 * Adds the marker and the block to every task list item below a node, and the block to every other
 * list item and heading that has one (see `markPlain`).
 */
function markTasks(node: Nodes, charOf: ReadonlyMap<string, string>): void {
	if (node.type === "listItem" && node.status !== undefined) {
		markItem(node, charOf);
	} else if (node.type === "listItem" || node.type === "heading") {
		markPlain(node);
	}
	if ("children" in node) {
		for (const child of node.children as Nodes[]) {
			markTasks(child, charOf);
		}
	}
}

/**
 * Writes one task item's marker and block into its paragraph. A task with neither text nor a
 * block is written with its status attribute, because a checkbox needs text after it.
 */
function markItem(item: ListItem, charOf: ReadonlyMap<string, string>): void {
	if (item.children[0]?.type !== "paragraph") {
		item.children.unshift({ type: "paragraph", children: [] });
	}
	const paragraph = item.children[0] as Paragraph;
	const children = paragraph.children as unknown as Loose[];
	const hasContent = children.length > 0;
	const plain: Attributes = {
		id: item.attributes?.id,
		values: { ...item.attributes?.values },
		flags: [...(item.attributes?.flags ?? [])],
	};
	const hasBlock = formatAttributes(plain) !== "";
	const status = item.status as string;
	const char = hasContent || hasBlock ? charOf.get(status) : undefined;
	const values =
		char === undefined ? { status, ...plain.values } : plain.values;
	const block = formatAttributes({ ...plain, values });
	const marker =
		char === undefined ? undefined : `[${char}]${hasContent ? " " : ""}`;
	if (marker !== undefined) {
		paragraph.children.unshift({ type: "taskMarker", value: marker });
	}
	if (block !== "") {
		const space = marker !== undefined || hasContent ? " " : "";
		insertBeforeComments(children, {
			type: "taskAttributes",
			value: `${space}${block}`,
		});
	}
}

/**
 * Writes a list item that is not a task, or a heading, with its trailing block. Without a block, a
 * text that would read as one (a brace group at its end) gets an escape before the brace, so that it
 * stays literal text. An escaped group is not escaped twice, and a malformed group that holds the
 * word `internal` is never escaped: an edit must not make an internal part readable.
 */
function markPlain(node: ListItem | Heading): void {
	const line: Line | undefined =
		node.type === "heading"
			? node
			: node.children[0]?.type === "paragraph"
				? node.children[0]
				: undefined;
	if (line === undefined) {
		return;
	}
	const block = formatAttributes({
		id: node.attributes?.id,
		values: { ...node.attributes?.values },
		flags: [...(node.attributes?.flags ?? [])],
	});
	if (block !== "") {
		const children = line.children as unknown as Loose[];
		const space = commentRunStart(children) > 0 ? " " : "";
		insertBeforeComments(children, {
			type: "taskAttributes",
			value: `${space}${block}`,
		});
		return;
	}
	escapeTrailingGroup(line);
}

/** Puts an escape before a brace group at the end of a line's text, when the group would read as a block. */
function escapeTrailingGroup(line: Line): void {
	const children = line.children as unknown as Loose[];
	const at = commentRunStart(children);
	const last = children[at - 1];
	if (last?.type !== "text") {
		return;
	}
	const value = (last.value as string).trimEnd();
	const found = findTrailingBlock(value);
	if (
		found === undefined ||
		(found.malformed && mentionsInternal(found.group))
	) {
		return;
	}
	children.splice(
		at - 1,
		1,
		{ type: "text", value: value.slice(0, found.start) },
		{ type: "taskEscape", value: "\\" },
		{ type: "text", value: value.slice(found.start) },
	);
}

/** A task piece is written as its value. */
function valueOf(node: unknown): string {
	return (node as TaskText).value;
}

/**
 * The `toMarkdown` handlers of the task pieces (`remark-stringify`'s `handlers` option). Use them
 * with `withTaskMarkers`: they write the marker, the block and the escapes, and the default handlers
 * write everything else.
 */
export const taskLineHandlers = {
	taskMarker: valueOf,
	taskAttributes: valueOf,
	taskEscape: valueOf,
};

/**
 * Whether a task item fits on one line (the serializer's choice between a line and the `todo`
 * fence): its only child is a paragraph with no line break, and the paragraph does not end in a
 * closing brace, which the line would read as a block.
 */
export function fitsOnLine(item: ListItem): boolean {
	const [paragraph, ...rest] = item.children;
	if (rest.length > 0 || paragraph?.type !== "paragraph") {
		return false;
	}
	const values = Object.values(item.attributes?.values ?? {});
	if (!values.every(isWritableValue)) {
		return false;
	}
	if (hasLineBreak(paragraph)) {
		return false;
	}
	const last = lastContent(paragraph.children as unknown as Loose[]);
	return !(
		last?.type === "text" && (last.value as string).trimEnd().endsWith("}")
	);
}

/** Whether a node holds a line break, a hard one or a newline in its text. */
function hasLineBreak(node: Nodes): boolean {
	if (node.type === "break") {
		return true;
	}
	if (node.type === "text") {
		return node.value.includes("\n");
	}
	return "children" in node && (node.children as Nodes[]).some(hasLineBreak);
}
