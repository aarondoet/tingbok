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
	ListItem,
	Node as MdastNode,
	Nodes,
	Paragraph,
	Root,
	RootContent,
} from "mdast";
import { coreRule } from "./rules.ts";
import type { BodyDiagnostic } from "./fences.ts";
import {
	type Attributes,
	findTrailingBlock,
	formatAttributes,
	isWritableValue,
	mentionsInternal,
} from "./attributes.ts";

/** One status of the registry: the checkbox character and the identifier it stands for. */
export interface StatusEntry {
	readonly char: string;
	readonly status: string;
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
		/** The attributes of the trailing block of a task line, without its `status`. */
		attributes?: Attributes;
		/** A trailing block that does not parse: its text and whether it marks an internal part. */
		malformed?: { group: string; internal: boolean };
		/** The diagnostics the parser found on this line (before lint). */
		diagnostics?: BodyDiagnostic[];
	}
}

/** A checkbox character that is punctuation or a symbol, the only ones read as an unknown status. */
const SYMBOL = /^[\p{P}\p{S}]$/u;

/** A status-like marker at the start of a line: `[c]` and then a space or the end. */
const MARKER = /^\[(.)\](?=[ \t]|$)/u;

/** The diagnostic of a rule on a list item, with the rule's level and message key. */
function diagnostic(
	item: ListItem,
	ruleId: string,
	inputs: Record<string, unknown>,
): BodyDiagnostic {
	const rule = coreRule(ruleId) as NonNullable<ReturnType<typeof coreRule>>;
	// The parser gives every node its source position; a list item is always parsed, never built.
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
 * Reads the trailing block of a task line into the item and removes it from the text. Returns
 * whether the block is malformed (then it stays as text). Only a line with a status takes a block,
 * and a line without a status takes one only when the block gives it one.
 */
function readBlock(item: ListItem, paragraph: Paragraph): boolean {
	const last = paragraph.children.at(-1);
	if (last?.type !== "text") {
		return false;
	}
	const found = findTrailingBlock(last.value);
	if (found === undefined) {
		return false;
	}
	if (found.malformed) {
		if (item.status === undefined) {
			return false;
		}
		item.malformed = {
			group: found.group,
			internal: mentionsInternal(found.group),
		};
		return true;
	}
	const { status, ...values } = found.attributes.values;
	if (item.status === undefined && status === undefined) {
		return false;
	}
	if (status !== undefined) {
		item.status = status;
	}
	item.attributes = { ...found.attributes, values };
	const rest = last.value.slice(0, found.start).trimEnd();
	if (rest === "") {
		paragraph.children.pop();
	} else {
		last.value = rest;
	}
	return false;
}

/**
 * Reads the task line of one list item in place. The character becomes the identifier; a line
 * without a status keeps its text unless its block gives it a status. Each pass sets the
 * diagnostics it finds and never adds to earlier ones, so a second pass changes nothing.
 */
function readItem(item: ListItem, byChar: ReadonlyMap<string, string>): void {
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
	if (readBlock(item, paragraph)) {
		diagnostics.push(diagnostic(item, "core/malformed-attributes", {}));
	}
	if (diagnostics.length > 0) {
		item.diagnostics = diagnostics;
	}
}

/** Visits the list items of a tree, nested ones included. */
function visit(node: Nodes | RootContent, byChar: ReadonlyMap<string, string>) {
	if (node.type === "listItem") {
		readItem(node, byChar);
	}
	if ("children" in node) {
		for (const child of node.children as Nodes[]) {
			visit(child, byChar);
		}
	}
}

/**
 * Reads the task lines of a parsed tree in place: maps the characters to their identifiers, reads
 * the trailing blocks and attaches the diagnostics. Run it before the inline tokens, which would
 * otherwise split the `#id` of a block.
 */
export function applyTaskLines(
	tree: Root,
	statuses: readonly StatusEntry[],
): Root {
	const byChar = new Map(statuses.map((entry) => [entry.char, entry.status]));
	visit(tree, byChar);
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
	}
	// Listed as root content too, so that `Nodes` (what the handlers take) includes them.
	interface RootContentMap {
		taskMarker: TaskText & { type: "taskMarker" };
		taskAttributes: TaskText & { type: "taskAttributes" };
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

/** Adds the marker and the block to every task list item below a node. */
function markTasks(node: Nodes, charOf: ReadonlyMap<string, string>): void {
	if (node.type === "listItem" && node.status !== undefined) {
		markItem(node, charOf);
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
	const hasContent = paragraph.children.length > 0;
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
		paragraph.children.push({
			type: "taskAttributes",
			value: `${space}${block}`,
		});
	}
}

/** A task piece is written as its value. */
function valueOf(node: unknown): string {
	return (node as TaskText).value;
}

/**
 * The `toMarkdown` handlers of the task pieces (`remark-stringify`'s `handlers` option). Use them
 * with `withTaskMarkers`: they write the marker and the block, and the default handlers write
 * everything else.
 */
export const taskLineHandlers = {
	taskMarker: valueOf,
	taskAttributes: valueOf,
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
	const last = paragraph.children.at(-1);
	return !(last?.type === "text" && last.value.trimEnd().endsWith("}"));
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
