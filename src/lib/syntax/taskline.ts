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
import type { ListItem, Nodes, Paragraph, Root, RootContent } from "mdast";
import { coreRule } from "./rules.ts";
import type { BodyDiagnostic } from "./fences.ts";
import {
	type Attributes,
	findTrailingBlock,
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
