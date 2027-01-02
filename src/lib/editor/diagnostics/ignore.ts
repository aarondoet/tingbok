/*
 * The ignore actions of a diagnostic: "Ignore this instance", "Ignore in this agenda item", "Ignore
 * in this block" and "Remove ignore". Each is one structured edit through `applyStructuredEdit` with
 * the acting user's origin, so it is attributed to that user and undone in one step.
 *
 * Where the suppression is written:
 * - an instance comment `<!-- lint-ignore rule reason="…" -->` at the end of the anchor's line (an
 *   existing comment of that line is extended when its reason fits, otherwise a second one follows);
 * - in YAML front matter (the protocol's or a block's) the YAML comment `# lint-ignore rule …`;
 * - the `lint-ignore` and `reason` attributes of the agenda item's heading;
 * - an entry of the `lint-ignore` key in the front matter of a raw-text block.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type { Diagnostic, DiagnosticLevel } from "@tingbok/plugin-sdk";
import type { Root } from "mdast";
import { Document, isMap, parseDocument } from "yaml";
import { formatAttributes, isWritableValue } from "#lib/syntax/attributes.ts";
import { isSuppressible } from "#lib/syntax/diagnostics.ts";
import { applyStructuredEdit, markRewritten } from "#lib/syntax/edit.ts";
import { headingScopeEnd, type Marked } from "#lib/syntax/internal.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import {
	readInstanceComment,
	readKey,
	readScopeAttributes,
	readYamlComment,
	REASON_KEY,
	REASON_LIMIT,
	SUPPRESSION_KEY,
	type SuppressionItem,
} from "#lib/syntax/suppression.ts";
import {
	type Loose,
	isSuppressionNode,
} from "#lib/syntax/suppression-comment.ts";

/** What an action needs to know about a diagnostic. */
export interface IgnoreTarget {
	readonly ruleId: string;
	readonly level: DiagnosticLevel;
	readonly anchor: Diagnostic["anchor"];
	readonly suppression?: Diagnostic["suppression"];
}

/** The ignore actions. */
export type IgnoreAction = "instance" | "agenda-item" | "block" | "remove";

/** What the surfaces may offer for a diagnostic. */
export interface IgnoreAvailability {
	/** "Ignore this instance" (a comment, or the YAML comment in front matter). */
	readonly instance: boolean;
	/** "Ignore in this agenda item". */
	readonly agendaItem: boolean;
	/** "Ignore in this block" (the diagnostic lies in a raw-text body; replaces the instance action). */
	readonly block: boolean;
	/** "Remove ignore" (the diagnostic is suppressed). */
	readonly remove: boolean;
	/** Whether the action needs a reason (an error). */
	readonly reasonRequired: boolean;
}

/** The result of an action. Nothing is written unless the status is `applied`. */
export type IgnoreOutcome = {
	readonly status:
		| "applied"
		/** The text already says it: no change. */
		| "unchanged"
		/** The action does not apply here (critical, no place for it, or the text has changed). */
		| "unavailable"
		/** An error needs a reason of 1 to 200 characters on one line. */
		| "reason-required"
		/** The heading already ignores other rules with another reason; the attribute holds one. */
		| "reason-conflict"
		/** The reason has characters that an attribute cannot hold. */
		| "unwritable-reason"
		/** The nesting rules refused the edit or the edit threw: the text is unchanged. */
		| "failed";
};

/** The YAML text where the anchor lies, and how to write into it. */
type Place =
	| { readonly kind: "protocol-yaml"; readonly node: Loose }
	| { readonly kind: "block-front"; readonly node: Loose }
	| { readonly kind: "raw-body"; readonly node: Loose }
	| { readonly kind: "text" };

/** The offsets of a node. */
function startOf(node: Loose): number {
	return node.position?.start.offset as number;
}

function endOf(node: Loose): number {
	return node.position?.end.offset as number;
}

/** Whether an offset lies in a node's range (the end counts, so an anchor at the end is inside). */
function covers(node: Loose, offset: number): boolean {
	return startOf(node) <= offset && offset <= endOf(node);
}

/** Finds the deepest block that covers an offset in a list of nodes. */
function blockAt(nodes: readonly Loose[], offset: number): Loose | undefined {
	for (const node of nodes) {
		if (node.type === "block" && covers(node, offset)) {
			return blockAt(node.children ?? [], offset) ?? node;
		}
	}
	return undefined;
}

/** Where an anchor lies: protocol front matter, a block's front matter, a raw body, or text. */
function placeOf(tree: Root, offset: number): Place {
	const top = tree.children as unknown as Loose[];
	const yaml = top.find((node) => node.type === "yaml" && covers(node, offset));
	if (yaml !== undefined) {
		return { kind: "protocol-yaml", node: yaml };
	}
	const block = blockAt(top, offset);
	if (block === undefined) {
		return { kind: "text" };
	}
	if (block.body !== undefined && offset >= (block.bodyOffset as number)) {
		return { kind: "raw-body", node: block };
	}
	return offset < (block.bodyOffset as number)
		? { kind: "block-front", node: block }
		: { kind: "text" };
}

/** The heading (depth 2) of the agenda item that holds an offset, found in a list of siblings. */
function agendaHeading(
	nodes: readonly Loose[],
	offset: number,
): Loose | undefined {
	for (const node of nodes) {
		if (node.type === "block" && covers(node, offset)) {
			const inner = agendaHeading(node.children ?? [], offset);
			if (inner !== undefined) {
				return inner;
			}
		}
	}
	let found: Loose | undefined;
	nodes.forEach((node, index) => {
		if (node.type !== "heading" || node.depth !== 2) {
			return;
		}
		const next = headingScopeEnd(nodes as unknown as Marked[], index);
		const end = next < nodes.length ? startOf(nodes[next] as Loose) : Infinity;
		if (startOf(node) <= offset && offset < end) {
			found = node;
		}
	});
	return found;
}

/** What the surfaces may offer for a diagnostic of the text. */
export function ignoreAvailability(
	tree: Root,
	target: IgnoreTarget,
): IgnoreAvailability {
	const offset = target.anchor.offsets.start;
	const place = placeOf(tree, offset);
	const suppressible = isSuppressible(target.level);
	const suppressed = target.suppression !== undefined;
	const open = suppressible && !suppressed;
	const heading = agendaHeading(tree.children as unknown as Loose[], offset);
	return {
		instance: open && place.kind !== "raw-body",
		block: open && place.kind === "raw-body",
		agendaItem:
			open &&
			place.kind !== "raw-body" &&
			place.kind !== "protocol-yaml" &&
			place.kind !== "block-front" &&
			heading !== undefined,
		remove: suppressed,
		reasonRequired: target.level === "error",
	};
}

/** Checks a reason: required for an error, at most 200 characters, one line. */
function reasonProblem(
	level: DiagnosticLevel,
	reason: string | undefined,
): "reason-required" | undefined {
	if (reason === undefined || reason.trim() === "") {
		return level === "error" ? "reason-required" : undefined;
	}
	return [...reason].length > REASON_LIMIT || /[\r\n]/u.test(reason)
		? "reason-required"
		: undefined;
}

/** The reason as the action uses it: trimmed, and none when empty. */
function cleanReason(reason: string | undefined): string | undefined {
	const trimmed = reason?.trim();
	return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

/** A reason as the comment grammar writes it: quoted, with `\` and `"` escaped. */
function quoted(reason: string): string {
	return `"${reason.replace(/\\/gu, "\\\\").replace(/"/gu, '\\"')}"`;
}

/** The body of a comment: the keyword, the rule IDs and the reason. */
function commentBody(rules: readonly string[], reason?: string): string {
	return `${SUPPRESSION_KEY} ${rules.join(",")}${reason === undefined ? "" : ` ${REASON_KEY}=${quoted(reason)}`}`;
}

/** The reason that the items of one comment share. */
function sharedReason(items: readonly SuppressionItem[]): string | undefined {
	return items[0]?.reason;
}

/** The offset where a 1-based line ends (before its line break), in a text. */
function lineEndOffset(source: string, line: number): number {
	return source.split("\n").slice(0, line).join("\n").length;
}

/** The phrasing containers that hold text lines. */
const CONTAINERS = ["paragraph", "heading", "tableCell"];

/** The container that ends the anchor's line: the last phrasing container that spans it. */
function containerOf(nodes: readonly Loose[], line: number): Loose | undefined {
	let found: Loose | undefined;
	const walk = (list: readonly Loose[]): void => {
		for (const node of list) {
			const { start, end } = node.position as unknown as {
				start: { line: number };
				end: { line: number };
			};
			if (start.line > line || end.line < line) {
				continue;
			}
			if (CONTAINERS.includes(node.type)) {
				found = node;
			} else {
				walk(node.children ?? []);
			}
		}
	};
	walk(nodes);
	return found;
}

/** The suppression comments of a container that start on a line. */
function commentsOn(container: Loose, line: number): Loose[] {
	return (container.children as Loose[]).filter(
		(node) => isSuppressionNode(node) && node.position?.start.line === line,
	);
}

/** Rewrites an instance comment node for some items (the rule IDs share one reason). */
function setComment(node: Loose, rules: readonly string[], reason?: string) {
	node.value = `<!-- ${commentBody(rules, reason)} -->`;
}

/** Stops an action: thrown inside the edit, so nothing is written. */
class Stop extends Error {
	constructor(readonly status: IgnoreOutcome["status"]) {
		super(status);
	}
}

/** The value, or a stop with `unavailable` when there is none. */
function need<T>(value: T | undefined | false): T {
	if (value === undefined || value === false) {
		throw new Stop("unavailable");
	}
	return value;
}

/** Inserts a new comment at the end of the anchor's line inside a container. */
function insertComment(
	container: Loose,
	line: number,
	source: string,
	comment: Loose,
): void {
	const children = container.children as Loose[];
	const spaced = (): Loose[] => [{ type: "text", value: " " }, comment];
	if ((container.position as unknown as Span).end.line === line) {
		// The end of the container: after every other child, so after its comments as well.
		children.push(...spaced());
		return;
	}
	// A line inside a paragraph: the text that holds the line break is split there.
	const at = lineEndOffset(source, line);
	const index = children.findIndex(
		(child) => startOf(child) <= at && at < endOf(child),
	);
	const child = need(children[index]);
	need(child.type === "text");
	const newlines = source.slice(startOf(child), at).split("\n").length - 1;
	const value = child.value as string;
	let split = -1;
	for (let seen = 0; seen <= newlines; seen++) {
		split = value.indexOf("\n", split + 1);
	}
	const before = value.slice(0, split).trimEnd();
	const pieces: Loose[] =
		before === "" ? [] : [{ type: "text", value: before }];
	pieces.push(...spaced(), { type: "text", value: value.slice(split) });
	children.splice(index, 1, ...pieces);
}

/** The end line of a node's position. */
interface Span {
	readonly end: { readonly line: number };
}

/** Writes an instance comment into the Markdown text. */
function instanceInText(
	tree: Root,
	source: string,
	target: IgnoreTarget,
	reason: string | undefined,
): void {
	const line = target.anchor.startLine;
	const container = need(
		containerOf(tree.children as unknown as Loose[], line),
	);
	let fit: { node: Loose; items: readonly SuppressionItem[] } | undefined;
	for (const node of commentsOn(container, line)) {
		const read = readInstanceComment(node.value as string);
		if (!read.ok) {
			continue;
		}
		if (read.items.some((item) => item.rule === target.ruleId)) {
			throw new Stop("unchanged");
		}
		if (fit === undefined && sharedReason(read.items) === reason) {
			fit = { node, items: read.items };
		}
	}
	if (fit === undefined) {
		const comment: Loose = {
			type: "html",
			value: `<!-- ${commentBody([target.ruleId], reason)} -->`,
		};
		insertComment(container, line, source, comment);
	} else {
		setComment(
			fit.node,
			[...fit.items.map((item) => item.rule), target.ruleId],
			reason,
		);
	}
	markRewritten([container]);
	markAncestors(tree, container);
}

/** Marks the ancestors of a node as rewritten, so the serializer does not copy them. */
function markAncestors(tree: Root, node: Loose): void {
	const path: Loose[] = [];
	const find = (list: readonly Loose[]): boolean => {
		for (const child of list) {
			path.push(child);
			if (child === node || find(child.children ?? [])) {
				return true;
			}
			path.pop();
		}
		return false;
	};
	find(tree.children as unknown as Loose[]);
	path.pop();
	markRewritten(path);
}

/** The YAML comment of a line: after the first `#` that follows a blank, outside quotes. */
function yamlCommentOf(line: string): { at: number; text: string } | undefined {
	let quote: string | undefined;
	for (let at = 0; at < line.length; at++) {
		const char = line.charAt(at);
		if (quote !== undefined) {
			if (char === quote) {
				quote = undefined;
			}
		} else if (char === '"' || char === "'") {
			quote = char;
		} else if (char === "#" && (at === 0 || /\s/u.test(line.charAt(at - 1)))) {
			return { at, text: line.slice(at + 1) };
		}
	}
	return undefined;
}

/** The YAML text where a diagnostic lies (the protocol's or a block's front matter) and how to write it. */
interface YamlSite {
	readonly source: string;
	/** The 1-based line of the text's first line. */
	readonly firstLine: number;
	readonly write: (text: string) => void;
}

/** The YAML site of a place that is front matter. */
function yamlSite(place: Place): YamlSite {
	if (place.kind === "protocol-yaml") {
		const node = place.node;
		return {
			source: node.value as string,
			firstLine: (node.position?.start.line as number) + 1,
			write: (text) => {
				node.value = text;
				markRewritten([node]);
			},
		};
	}
	const block = (place as { node: Loose }).node;
	const front = block.frontMatter as {
		source: string;
		document?: Document;
		error?: string;
		line: number;
	};
	need(front.error === undefined && front.document !== undefined);
	return {
		source: front.source,
		firstLine: (block.position?.start.line as number) + 1 + front.line,
		write: (text) => {
			front.source = text;
			front.document = parseDocument(text);
			markRewritten([block]);
		},
	};
}

/** The line of the site that holds the anchor, and its text. */
function yamlLineOf(
	site: YamlSite,
	target: IgnoreTarget,
): { index: number; lines: string[]; current: string } {
	const lines = site.source.split("\n");
	const index = target.anchor.startLine - site.firstLine;
	return { index, lines, current: need(lines[index]) };
}

/**
 * Writes the YAML comment at the end of the anchor's line of front matter. The result must read as the
 * same data, so a line inside a block scalar (which would swallow the comment) is refused.
 */
function ignoreInYaml(
	place: Place,
	target: IgnoreTarget,
	reason: string | undefined,
): void {
	const site = yamlSite(place);
	const { index, lines, current } = yamlLineOf(site, target);
	need(current.trim() !== "");
	const comment = yamlCommentOf(current);
	if (comment === undefined) {
		lines[index] =
			`${current.trimEnd()} # ${commentBody([target.ruleId], reason)}`;
	} else {
		const read = need(
			readYamlComment(comment.text).ok && readYamlComment(comment.text),
		);
		const items = (read as { items: readonly SuppressionItem[] }).items;
		if (items.some((item) => item.rule === target.ruleId)) {
			throw new Stop("unchanged");
		}
		need(sharedReason(items) === reason);
		const rules = [...items.map((item) => item.rule), target.ruleId];
		lines[index] =
			`${current.slice(0, comment.at)}# ${commentBody(rules, reason)}`;
	}
	const next = lines.join("\n");
	const before = parseDocument(site.source);
	const after = parseDocument(next);
	need(
		after.errors.length === 0 &&
			JSON.stringify(after.toJS()) === JSON.stringify(before.toJS()),
	);
	site.write(next);
}

/** The `lint-ignore` entries of a block's front matter. */
function blockEntries(block: Loose): SuppressionItem[] {
	const front = block.frontMatter as { document?: Document; error?: string };
	need(front.error === undefined);
	const value = (front.document?.toJS() as Record<string, unknown> | null)?.[
		SUPPRESSION_KEY
	];
	if (value === undefined) {
		return [];
	}
	const read = readKey(value);
	return need(read.ok && [...read.items]);
}

/** Writes the entries of the `lint-ignore` key; no entries remove the key. */
function writeEntries(block: Loose, items: readonly SuppressionItem[]): void {
	const front = block.frontMatter as { document?: Document };
	const document = (front.document ??= new Document({}));
	if (items.length === 0) {
		document.delete(SUPPRESSION_KEY);
		if (isMap(document.contents) && document.contents.items.length === 0) {
			// Nothing else is left: the block has no front matter any more.
			front.document = undefined;
		}
	} else {
		document.set(
			SUPPRESSION_KEY,
			document.createNode(
				items.map((item) =>
					item.reason === undefined
						? { rule: item.rule }
						: { rule: item.rule, reason: item.reason },
				),
			),
		);
	}
	markRewritten([block]);
}

/** Adds an entry to the `lint-ignore` key of the raw-text block that holds the anchor. */
function ignoreInBlock(
	place: Place,
	target: IgnoreTarget,
	reason: string | undefined,
): void {
	const block = (place as { node: Loose }).node;
	const entries = blockEntries(block);
	if (entries.some((entry) => entry.rule === target.ruleId)) {
		throw new Stop("unchanged");
	}
	writeEntries(block, [
		...entries,
		reason === undefined
			? { rule: target.ruleId }
			: { rule: target.ruleId, reason },
	]);
}

/** Adds the rule to the `lint-ignore` attribute of the agenda item's heading. */
function ignoreInAgendaItem(
	tree: Root,
	target: IgnoreTarget,
	reason: string | undefined,
): void {
	const heading = need(
		agendaHeading(
			tree.children as unknown as Loose[],
			target.anchor.offsets.start,
		),
	);
	if (reason !== undefined && !isWritableValue(reason)) {
		throw new Stop("unwritable-reason");
	}
	const attributes = heading.attributes ?? { values: {}, flags: [] };
	const existing = readScopeAttributes(heading.attributes);
	let rules = [target.ruleId];
	if (existing !== undefined) {
		const read = need(existing.ok && existing);
		const items = (read as { items: readonly SuppressionItem[] }).items;
		if (items.some((item) => item.rule === target.ruleId)) {
			throw new Stop("unchanged");
		}
		if (sharedReason(items) !== reason) {
			throw new Stop("reason-conflict");
		}
		rules = [...items.map((item) => item.rule), target.ruleId];
	}
	attributes.values[SUPPRESSION_KEY] = rules.join(",");
	if (reason !== undefined) {
		attributes.values[REASON_KEY] = reason;
	}
	heading.attributes = attributes;
	markRewritten([heading]);
	markAncestors(tree, heading);
}

/** The items without a rule. */
function without(
	items: readonly SuppressionItem[],
	rule: string,
): SuppressionItem[] {
	return items.filter((item) => item.rule !== rule);
}

/** Removes the rule from the instance comment or YAML comment of the anchor's line. */
function removeInstance(tree: Root, place: Place, target: IgnoreTarget): void {
	const line = target.anchor.startLine;
	if (place.kind === "protocol-yaml" || place.kind === "block-front") {
		removeFromYaml(place, target);
		return;
	}
	const container = need(
		containerOf(tree.children as unknown as Loose[], line),
	);
	const children = container.children as Loose[];
	const node = need(
		commentsOn(container, line).find((comment) => {
			const read = readInstanceComment(comment.value as string);
			return read.ok && read.items.some((item) => item.rule === target.ruleId);
		}),
	);
	const read = readInstanceComment(node.value as string) as {
		items: readonly SuppressionItem[];
	};
	const rest = without(read.items, target.ruleId);
	if (rest.length > 0) {
		setComment(
			node,
			rest.map((item) => item.rule),
			sharedReason(rest),
		);
	} else {
		// The comment goes, with the blank before it.
		const index = children.indexOf(node);
		const before = children[index - 1] as Loose;
		const blank =
			before.type === "text" && /^\s*$/u.test(before.value as string);
		children.splice(blank ? index - 1 : index, blank ? 2 : 1);
		const last = children[(blank ? index - 1 : index) - 1] as Loose;
		if (last.type === "text") {
			last.value = (last.value as string).replace(/[ \t]+$/u, "");
		}
	}
	markRewritten([container]);
	markAncestors(tree, container);
}

/** Removes the rule from a YAML comment. */
function removeFromYaml(place: Place, target: IgnoreTarget): void {
	const site = yamlSite(place);
	const { index, lines, current } = yamlLineOf(site, target);
	const comment = need(yamlCommentOf(current));
	const read = readYamlComment(comment.text);
	const items = need(read.ok && read.items);
	need(items.some((item) => item.rule === target.ruleId));
	const rest = without(items, target.ruleId);
	lines[index] =
		rest.length === 0
			? current.slice(0, comment.at).trimEnd()
			: `${current.slice(0, comment.at)}# ${commentBody(
					rest.map((item) => item.rule),
					sharedReason(rest),
				)}`;
	site.write(lines.join("\n"));
}

/** The heading or item whose attribute ignores the rule for a scope that holds the anchor; the innermost. */
function scopeOwner(tree: Root, target: IgnoreTarget): Loose | undefined {
	const offset = target.anchor.offsets.start;
	let found: Loose | undefined;
	const walk = (nodes: readonly Loose[]): void => {
		nodes.forEach((node, index) => {
			if (node.type === "heading" || node.type === "listItem") {
				const read = readScopeAttributes(node.attributes);
				if (
					read?.ok === true &&
					read.items.some((item) => item.rule === target.ruleId)
				) {
					const next = headingScopeEnd(nodes as unknown as Marked[], index);
					const end =
						node.type === "listItem"
							? endOf(node)
							: next < nodes.length
								? startOf(nodes[next] as Loose)
								: Infinity;
					if (startOf(node) <= offset && offset <= end) {
						found = node;
					}
				}
			}
			walk(node.children ?? []);
		});
	};
	walk(tree.children as unknown as Loose[]);
	return found;
}

/** Removes the rule from the innermost heading or item attribute, or from a block's key. */
function removeScope(tree: Root, target: IgnoreTarget): void {
	if (target.suppression?.scope === "block") {
		const block = need(
			blockAt(tree.children as unknown as Loose[], target.anchor.offsets.start),
		);
		const entries = blockEntries(block);
		need(entries.some((entry) => entry.rule === target.ruleId));
		writeEntries(block, without(entries, target.ruleId));
		return;
	}
	const owner = need(scopeOwner(tree, target));
	const attributes = owner.attributes as NonNullable<Loose["attributes"]>;
	const read = readScopeAttributes(attributes) as {
		items: readonly SuppressionItem[];
	};
	const rest = without(read.items, target.ruleId);
	if (rest.length === 0) {
		delete attributes.values[SUPPRESSION_KEY];
		delete attributes.values[REASON_KEY];
	} else {
		attributes.values[SUPPRESSION_KEY] = rest
			.map((item) => item.rule)
			.join(",");
	}
	if (formatAttributes(attributes) === "") {
		delete owner.attributes;
	}
	markRewritten([owner]);
	markAncestors(tree, owner);
}

/** What an action takes. */
export interface IgnoreInput {
	readonly ytext: Parameters<typeof applyStructuredEdit>[0];
	readonly origin: unknown;
	readonly registry: SyntaxRegistry;
	readonly target: IgnoreTarget;
	readonly action: IgnoreAction;
	/** The reason, for the actions that take one (required for an error). */
	readonly reason?: string;
}

/** Runs the action on the tree, for the place the anchor lies in. */
function run(input: IgnoreInput, source: string, tree: Root): void {
	const { target, action } = input;
	const place = placeOf(tree, target.anchor.offsets.start);
	const reason = cleanReason(input.reason);
	if (action === "remove") {
		if (target.suppression?.scope === "instance") {
			removeInstance(tree, place, target);
		} else {
			removeScope(tree, target);
		}
	} else if (action === "agenda-item") {
		need(place.kind === "text");
		ignoreInAgendaItem(tree, target, reason);
	} else if (action === "block") {
		need(place.kind === "raw-body");
		ignoreInBlock(place, target, reason);
	} else if (place.kind === "text") {
		instanceInText(tree, source, target, reason);
	} else {
		need(place.kind !== "raw-body");
		ignoreInYaml(place, target, reason);
	}
}

/**
 * Applies an ignore action as one structured edit with the user's origin. The text is read again, so
 * an action on a diagnostic whose text has changed meanwhile finds nothing to do and reports
 * `unavailable`.
 */
export function applyIgnore(input: IgnoreInput): IgnoreOutcome {
	const { target, action } = input;
	if (action !== "remove") {
		if (!isSuppressible(target.level)) {
			return { status: "unavailable" };
		}
		const problem = reasonProblem(target.level, input.reason);
		if (problem !== undefined) {
			return { status: problem };
		}
	}
	const source = input.ytext.toString();
	try {
		applyStructuredEdit(
			input.ytext,
			(tree) => {
				run(input, source, tree);
				return tree;
			},
			input.origin,
			input.registry,
		);
	} catch (error) {
		return { status: error instanceof Stop ? error.status : "failed" };
	}
	return { status: "applied" };
}
