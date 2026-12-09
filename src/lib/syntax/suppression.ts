/*
 * The suppression parser: the three forms of `lint-ignore` read from the parsed tree.
 *
 * - **instance**: an HTML comment `<!-- lint-ignore <ruleId>[,<ruleId>...] [reason="..."] -->` at the
 *   end of a line that holds text. In YAML front matter the same grammar follows `#` at the end of a
 *   line. It stays in the tree as an inline `html` node, so the serializer writes it back where it
 *   was and no structure changes.
 * - **scope**: the attribute `lint-ignore=… reason=…` in the trailing `{…}` block of a heading or a
 *   list item (the attribute grammar of attributes.ts; the attributes stay on the node).
 * - **key**: a `lint-ignore` key in a block's front matter, a list of `{ rule, reason? }`. The key is
 *   removed from the block's data (`fences.ts`) but kept in its YAML Document, so it is written back.
 *
 * Every malformed input fails closed: the reader reports it with a problem and the suppression
 * takes no effect. The reader never throws. What a suppression does to a diagnostic is decided by
 * the suppression pass (lint.ts), not here.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type { Root } from "mdast";
import {
	type Document,
	isMap,
	isScalar,
	parseDocument,
	visit as visitYaml,
} from "yaml";
import type { Attributes } from "./attributes.ts";
import { parseRuleId } from "./diagnostics.ts";

/** The name of the suppression in comments, attributes and front-matter keys. */
export const SUPPRESSION_KEY = "lint-ignore";

/** The name of the reason in comments and attributes. */
export const REASON_KEY = "reason";

/** The longest reason, in characters (code points). */
export const REASON_LIMIT = 200;

/** Where a suppression is written. */
export type SuppressionForm = "instance" | "scope" | "key";

/** Why a suppression cannot take effect. */
export type SuppressionProblem =
	/** No rule ID: a bare `lint-ignore`, a bare flag, or a reason without rules. */
	| "bare"
	/** An empty entry in the rule list, or an empty list. */
	| "empty-list"
	/** A rule ID that does not follow the grammar (base or instance part). */
	| "invalid-rule"
	/** A quoted reason that is not closed. */
	| "unterminated-quote"
	/** A backslash in a reason that is not followed by `"` or `\`. */
	| "bad-escape"
	/** Text after the rule IDs or the reason that is not part of the grammar. */
	| "trailing-text"
	/** A reason longer than `REASON_LIMIT`. */
	| "reason-too-long"
	/** A reason with a line break. */
	| "reason-line-break"
	/** A front-matter `lint-ignore` that is not a list of `{ rule, reason? }`. */
	| "key-shape"
	/** A `lint-ignore` key in the protocol's front matter, which has no effect. */
	| "reserved-key"
	/** A comment that is not at the end of a line with text before it. */
	| "placement";

/** One rule of a suppression, with its reason when it has one. */
export interface SuppressionItem {
	readonly rule: string;
	readonly reason?: string;
}

/** The outcome of reading one suppression. */
export type SuppressionRead =
	| { readonly ok: true; readonly items: readonly SuppressionItem[] }
	| { readonly ok: false; readonly problem: SuppressionProblem };

/** A suppression found in the tree, valid or not. */
export interface SuppressionRecord {
	readonly form: SuppressionForm;
	/** The 1-based line where the suppression is written (the heading's or item's first line for a scope). */
	readonly line: number;
	/** The node that carries the suppression: the line's container, a heading or item, a block or a YAML node. */
	readonly node: Loose;
	readonly read: SuppressionRead;
}

/** A node as this module reads it: the fields of the mdast nodes it uses. */
export interface Loose {
	type: string;
	value?: string;
	children?: Loose[];
	position?: {
		start: { line: number; offset?: number };
		end: { offset?: number };
	};
	attributes?: Attributes;
	[field: string]: unknown;
}

/** The fields of a YAML node that suppressions read: its comments and its source range. */
interface YamlNode {
	comment?: unknown;
	commentBefore?: unknown;
	range: [number, number, number];
}

/** Phrasing containers: the lines that an instance comment can end. */
const PHRASING_LINES: readonly string[] = ["paragraph", "heading", "tableCell"];

/** The start of a suppression comment (inline HTML): `<!--`, optional spaces, the keyword. */
const COMMENT_START = /^<!--\s*lint-ignore(?![\w-])/u;

/** The start of a YAML comment: optional spaces, the keyword. */
const YAML_START = /^\s*lint-ignore(?![\w-])/u;

/** The keyword at the start of a comment body (after the comment opener). */
const BODY_START = /^\s*lint-ignore/u;

/** What may follow a suppression comment on its line: spaces and other suppression comments. */
const LINE_TAIL = /^(?:\s|<!--\s*lint-ignore(?![\w-])[\s\S]*?-->)*$/u;

/** The same for a table cell, whose line goes on with its closing pipe. */
const CELL_TAIL = /^(?:[\s|]|<!--\s*lint-ignore(?![\w-])[\s\S]*?-->)*$/u;

/** The rule list token of a comment body: up to a space or a quote. */
const RULE_LIST = /^[^\s"]*/u;

/** Whether an inline HTML value starts a suppression comment (so a comment of another kind is not one). */
export function isSuppressionHtml(value: string): boolean {
	return COMMENT_START.test(value);
}

/** Whether a node is an inline HTML node that starts a suppression comment. */
export function isSuppressionNode(node: Loose): boolean {
	return node.type === "html" && isSuppressionHtml(node.value as string);
}

/** A failed read. */
function fail(problem: SuppressionProblem): SuppressionRead {
	return { ok: false, problem };
}

/** A successful read of one rule list with the reason that all of its rules share. */
function ok(rules: readonly string[], reason?: string): SuppressionRead {
	return {
		ok: true,
		items: rules.map((rule) =>
			reason === undefined ? { rule } : { rule, reason },
		),
	};
}

/** Whether every rule ID of a list follows the grammar, and the list is not empty. */
function readRules(list: string): string[] | SuppressionProblem {
	const rules = list.split(",");
	if (rules.some((rule) => rule === "")) {
		return "empty-list";
	}
	if (rules.some((rule) => parseRuleId(rule) === undefined)) {
		return "invalid-rule";
	}
	return rules;
}

/** Whether a reason is short enough. A reason with a line break is checked by the caller. */
function reasonFits(reason: string): SuppressionProblem | undefined {
	if (/[\r\n]/u.test(reason)) {
		return "reason-line-break";
	}
	return [...reason].length > REASON_LIMIT ? "reason-too-long" : undefined;
}

/**
 * Reads the quoted reason of a comment body, from `reason=` to the closing quote, which must end
 * the body. A backslash escapes `"` and `\`; nothing else is an escape.
 */
function readReason(text: string): { reason: string } | SuppressionProblem {
	if (!text.startsWith(`${REASON_KEY}=`)) {
		return "trailing-text";
	}
	const quote = text.slice(REASON_KEY.length + 1);
	if (!quote.startsWith('"')) {
		return "trailing-text";
	}
	let reason = "";
	for (let at = 1; at < quote.length; at++) {
		const char = quote.charAt(at);
		if (char === '"') {
			return quote.slice(at + 1).trim() === "" ? { reason } : "trailing-text";
		}
		if (char === "\\") {
			const next = quote.charAt(at + 1);
			if (next === '"' || next === "\\") {
				reason += next;
				at += 1;
				continue;
			}
			return next === "" ? "unterminated-quote" : "bad-escape";
		}
		if (char === "\n" || char === "\r") {
			return "reason-line-break";
		}
		reason += char;
	}
	return "unterminated-quote";
}

/**
 * Reads the body of an instance comment or of a YAML comment: the keyword, the rule IDs and an
 * optional reason. The body starts after the comment opener (`<!--` or `#`) and ends before its
 * closer. The caller has checked that the body starts with the keyword.
 */
function readBody(body: string): SuppressionRead {
	const keyword = BODY_START.exec(body);
	if (keyword === null) {
		return fail("bare");
	}
	let rest = body.slice(keyword[0].length);
	if (rest !== "" && !/^\s/u.test(rest)) {
		return fail("bare");
	}
	rest = rest.trimStart();
	const list = (RULE_LIST.exec(rest) as RegExpExecArray)[0];
	if (list === "" || rest.startsWith(`${REASON_KEY}=`)) {
		return fail("bare");
	}
	const rules = readRules(list);
	if (typeof rules === "string") {
		return fail(rules);
	}
	rest = rest.slice(list.length).trimStart();
	if (rest === "") {
		return ok(rules);
	}
	const reason = readReason(rest);
	if (typeof reason === "string") {
		return fail(reason);
	}
	const problem = reasonFits(reason.reason);
	return problem === undefined ? ok(rules, reason.reason) : fail(problem);
}

/** Reads an instance comment, the whole inline HTML value `<!-- … -->`. */
export function readInstanceComment(raw: string): SuppressionRead {
	if (!raw.startsWith("<!--") || !raw.endsWith("-->")) {
		return fail("bare");
	}
	return readBody(raw.slice(4, -3));
}

/** Reads a YAML comment (its text after `#`) at the end of a line of front matter. */
export function readYamlComment(comment: string): SuppressionRead {
	return readBody(comment);
}

/**
 * Reads the scope attributes of a heading or a list item. Undefined when the block carries neither
 * `lint-ignore` nor `reason`; a `reason` without rules, or a bare `lint-ignore` flag, is malformed.
 */
export function readScopeAttributes(
	attributes: Attributes | undefined,
): SuppressionRead | undefined {
	if (attributes === undefined) {
		return undefined;
	}
	const { values, flags } = attributes;
	if (flags.includes(SUPPRESSION_KEY)) {
		return fail("bare");
	}
	if (!Object.hasOwn(values, SUPPRESSION_KEY)) {
		return Object.hasOwn(values, REASON_KEY) ? fail("bare") : undefined;
	}
	const rules = readRules(values[SUPPRESSION_KEY] as string);
	if (typeof rules === "string") {
		return fail(rules);
	}
	const reason = values[REASON_KEY];
	if (reason === undefined) {
		return ok(rules);
	}
	const problem = reasonFits(reason);
	return problem === undefined ? ok(rules, reason) : fail(problem);
}

/** Whether a value is a plain object (a YAML mapping, not an array or null). */
function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads the `lint-ignore` key of a block's front matter: a non-empty list of `{ rule, reason? }`
 * and nothing else in each entry.
 */
export function readKey(value: unknown): SuppressionRead {
	if (!Array.isArray(value)) {
		return fail("key-shape");
	}
	if (value.length === 0) {
		return fail("empty-list");
	}
	const items: SuppressionItem[] = [];
	for (const entry of value) {
		if (!isPlainObject(entry)) {
			return fail("key-shape");
		}
		const { rule, reason } = entry;
		if (Object.keys(entry).some((key) => key !== "rule" && key !== "reason")) {
			return fail("key-shape");
		}
		if (
			typeof rule !== "string" ||
			(reason !== undefined && typeof reason !== "string")
		) {
			return fail("key-shape");
		}
		if (parseRuleId(rule) === undefined) {
			return fail("invalid-rule");
		}
		const problem = reason === undefined ? undefined : reasonFits(reason);
		if (problem !== undefined) {
			return fail(problem);
		}
		items.push(reason === undefined ? { rule } : { rule, reason });
	}
	return { ok: true, items };
}

/** The front matter's data without its `lint-ignore` key. Other values are returned unchanged. */
export function withoutSuppressionKey(data: unknown): unknown {
	if (!isPlainObject(data) || !Object.hasOwn(data, SUPPRESSION_KEY)) {
		return data;
	}
	const rest: Record<string, unknown> = { ...data };
	delete rest[SUPPRESSION_KEY];
	return rest;
}

/**
 * Whether an instance comment is placed where it counts: its line holds text before it, and only
 * blanks, other suppression comments (and, in a table cell, the closing pipe) follow it on the line.
 */
function atLineEnd(
	comment: Loose,
	parent: Loose,
	siblings: readonly Loose[],
	index: number,
	source: string,
): boolean {
	if (!PHRASING_LINES.includes(parent.type)) {
		return false;
	}
	let content = false;
	for (let before = index - 1; before >= 0; before--) {
		const sibling = siblings[before] as Loose;
		if (sibling.type === "html") {
			continue;
		}
		if (sibling.type === "break") {
			break;
		}
		if (sibling.type === "text") {
			const value = sibling.value as string;
			const newline = value.lastIndexOf("\n");
			if (value.slice(newline + 1).trim() !== "") {
				content = true;
				break;
			}
			if (newline !== -1) {
				break;
			}
			continue;
		}
		content = true;
		break;
	}
	if (!content) {
		return false;
	}
	const end = comment.position?.end.offset as number;
	const newline = source.indexOf("\n", end);
	const rest = source.slice(end, newline === -1 ? source.length : newline);
	return (parent.type === "tableCell" ? CELL_TAIL : LINE_TAIL).test(rest);
}

/** The 1-based line of a YAML node, given the offset of its start in the front matter's text. */
function yamlLine(source: string, offset: number, firstLine: number): number {
	return firstLine + source.slice(0, offset).split("\n").length - 1;
}

/**
 * A YAML comment that yaml gives to the node after it. When it ends the line before that node
 * (`attendees:   # lint-ignore …` above a block list), it is the end-of-line form of that line, and
 * it is read as such. Any other comment of its own line is misplaced.
 */
function beforeRecord(
	source: string,
	firstLine: number,
	line: number,
	comment: string,
	node: Loose,
): SuppressionRecord {
	// The lines of the front matter after a sentinel, so the line before the first one exists.
	const lines = ["", ...source.split("\n")];
	const previous = (lines[line - firstLine] as string).trimEnd();
	const tail = `#${comment.trimEnd()}`;
	const endsKeyLine =
		previous.endsWith(tail) && previous.slice(0, -tail.length).trim() !== "";
	return endsKeyLine
		? { form: "instance", line: line - 1, node, read: readYamlComment(comment) }
		: { form: "instance", line, node, read: fail("placement") };
}

/** The records of the `lint-ignore` key and of the YAML comments of one front matter. */
function documentRecords(
	document: Document,
	source: string,
	firstLine: number,
	node: Loose,
	reserved: boolean,
): SuppressionRecord[] {
	const records: SuppressionRecord[] = [];
	const contents = document.contents;
	const pair = isMap(contents)
		? contents.items.find(
				(item) => isScalar(item.key) && item.key.value === SUPPRESSION_KEY,
			)
		: undefined;
	if (pair !== undefined) {
		const offset = (pair.key as YamlNode).range[0];
		records.push({
			form: "key",
			line: yamlLine(source, offset, firstLine),
			node,
			read: reserved
				? fail("reserved-key")
				: readKey(
						(document.toJS() as Record<string, unknown>)[SUPPRESSION_KEY],
					),
		});
	}
	visitYaml(document, (_key, item) => {
		// An empty document has no contents, and the visitor is then called with null.
		const yaml = item as YamlNode | null;
		if (yaml === null) {
			return undefined;
		}
		if (typeof yaml.comment === "string" && YAML_START.test(yaml.comment)) {
			records.push({
				form: "instance",
				line: yamlLine(source, yaml.range[0], firstLine),
				node,
				read: readYamlComment(yaml.comment),
			});
		}
		if (
			typeof yaml.commentBefore === "string" &&
			YAML_START.test(yaml.commentBefore)
		) {
			records.push(
				beforeRecord(
					source,
					firstLine,
					yamlLine(source, yaml.range[0], firstLine),
					yaml.commentBefore,
					node,
				),
			);
		}
		return undefined;
	});
	return records;
}

/** The records of a block's front matter: its `lint-ignore` key and the comments in its YAML. A front matter that does not read is no source of suppressions (fail closed). */
function blockRecords(node: Loose): SuppressionRecord[] {
	const front = node.frontMatter as
		| { document?: Document; source: string; line: number; error?: string }
		| undefined;
	if (front?.document === undefined || front.error !== undefined) {
		return [];
	}
	const firstLine = (node.position?.start.line as number) + 1 + front.line;
	return documentRecords(front.document, front.source, firstLine, node, false);
}

/** The records of a protocol's front matter (the `yaml` node): its YAML comments, and a reserved key. */
function protocolRecords(node: Loose): SuppressionRecord[] {
	const source = node.value as string;
	const document = parseDocument(source);
	if (document.errors.length > 0) {
		return [];
	}
	const firstLine = (node.position?.start.line as number) + 1;
	return documentRecords(document, source, firstLine, node, true);
}

/** The record of an inline or block HTML node that starts a suppression comment. */
function commentRecord(
	node: Loose,
	parent: Loose,
	siblings: readonly Loose[],
	index: number,
	source: string,
): SuppressionRecord {
	const placed = atLineEnd(node, parent, siblings, index, source);
	return {
		form: "instance",
		line: node.position?.start.line as number,
		node: parent,
		read: placed
			? readInstanceComment(node.value as string)
			: fail("placement"),
	};
}

/** Walks a node: the comments of its children, the scope attributes, the keys and the YAML. */
function collect(node: Loose, source: string, out: SuppressionRecord[]): void {
	if (node.type === "yaml") {
		out.push(...protocolRecords(node));
		return;
	}
	if (node.type === "block") {
		out.push(...blockRecords(node));
	}
	if (node.type === "heading" || node.type === "listItem") {
		const read = readScopeAttributes(node.attributes);
		if (read !== undefined) {
			out.push({
				form: "scope",
				line: node.position?.start.line as number,
				node,
				read,
			});
		}
	}
	const children = node.children ?? [];
	children.forEach((child, index) => {
		if (isSuppressionNode(child)) {
			out.push(commentRecord(child, node, children, index, source));
		} else {
			collect(child, source, out);
		}
	});
}

/**
 * Every suppression of a parsed tree, valid or malformed, in document order within each kind. The
 * tree must be the parse of `source` (its positions are offsets into it). Nothing is changed.
 */
export function readSuppressions(
	tree: Root,
	source: string,
): SuppressionRecord[] {
	const out: SuppressionRecord[] = [];
	collect(tree as unknown as Loose, source, out);
	return out;
}

/**
 * The index where a line's trailing run starts: the suppression comments at its end, with the blank
 * text between them. The content of the line ends before this index (`children[index - 1]`), and
 * a block or an escape is written before the run, so the run stays at the end of the line.
 */
export function commentRunStart(children: readonly Loose[]): number {
	let at = children.length;
	while (at > 0) {
		const last = children[at - 1] as Loose;
		const blank = last.type === "text" && /^\s*$/u.test(last.value as string);
		if (!blank && !isSuppressionNode(last)) {
			break;
		}
		at -= 1;
	}
	return at;
}

/** The last node of a line's content: the one before its trailing run of suppression comments. */
export function lastContent(children: readonly Loose[]): Loose | undefined {
	return children[commentRunStart(children) - 1];
}

/** Inserts a node of a line before its trailing run of suppression comments. */
export function insertBeforeComments(children: Loose[], node: Loose): void {
	children.splice(commentRunStart(children), 0, node);
}

/**
 * Writes a blank before each suppression comment of a line's trailing run that does not follow one,
 * so that the canonical text puts a space between the text and its comments. Mutates the tree,
 * which the serializer passes a copy of.
 */
export function spaceSuppressionComments(tree: Root): Root {
	const visit = (node: Loose): void => {
		const children = node.children ?? [];
		if (PHRASING_LINES.includes(node.type)) {
			spaceRun(children);
		}
		children.forEach(visit);
	};
	visit(tree as unknown as Loose);
	return tree;
}

/** Adds the blanks of one line's trailing run (see `spaceSuppressionComments`). */
function spaceRun(children: Loose[]): void {
	for (let at = children.length - 1; at >= commentRunStart(children); at--) {
		const node = children[at] as Loose;
		if (!isSuppressionNode(node)) {
			continue;
		}
		const before = children[at - 1];
		if (
			before !== undefined &&
			before.type !== "break" &&
			!endsWithBlank(before)
		) {
			children.splice(at, 0, { type: "text", value: " " });
		}
	}
}

/** Whether a written piece already ends with a blank. */
function endsWithBlank(node: Loose): boolean {
	if (node.type === "text" || node.type === "taskMarker") {
		return /\s$/u.test(node.value as string);
	}
	return false;
}
