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
	type Loose,
	readInstanceComment,
	readKey,
	readScopeAttributes,
	readYamlComment,
	isSuppressionNode,
	REASON_KEY,
	REASON_LIMIT,
	SUPPRESSION_KEY,
	type SuppressionItem,
} from "#lib/syntax/suppression.ts";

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
	if (block.children === undefined && block.body === undefined) {
		return { kind: "text" };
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
	let offset = 0;
	for (let at = 1; at < line; at++) {
		const next = source.indexOf("\n", offset);
		if (next === -1) {
			return source.length;
		}
		offset = next + 1;
	}
	const end = source.indexOf("\n", offset);
	return (
		(end === -1 ? source.length : end) - (source[offset - 1] === "\r" ? 0 : 0)
	);
}

/** The phrasing containers that hold text lines. */
const CONTAINERS = ["paragraph", "heading", "tableCell"];

/** The container that ends the anchor's line: the last phrasing container that spans it. */
function containerOf(nodes: readonly Loose[], line: number): Loose | undefined {
	let found: Loose | undefined;
	const walk = (list: readonly Loose[]): void => {
		for (const node of list) {
			const start = node.position?.start.line;
			const end = (node.position as { end: { line: number } } | undefined)?.end
				.line;
			if (start === undefined || end === undefined) {
				continue;
			}
			if (start > line || end < line) {
				continue;
			}
			if (CONTAINERS.includes(node.type)) {
				found = node;
				continue;
			}
			walk(node.children ?? []);
		}
	};
	walk(nodes);
	return found;
}

/** The comments of a container that are on a line, with their index in the children. */
function commentsOn(
	container: Loose,
	line: number,
): { node: Loose; index: number }[] {
	const out: { node: Loose; index: number }[] = [];
	(container.children ?? []).forEach((node, index) => {
		if (isSuppressionNode(node) && node.position?.start.line === line) {
			out.push({ node, index });
		}
	});
	return out;
}

/** Rewrites an instance comment node for some items (the rule IDs share one reason). */
function setComment(node: Loose, rules: readonly string[], reason?: string) {
	node.value = `<!-- ${commentBody(rules, reason)} -->`;
}

/** Inserts a new comment at the end of the anchor's line inside a container. */
function insertComment(
	container: Loose,
	line: number,
	source: string,
	comment: Loose,
): boolean {
	const children = (container.children ??= []);
	const lastLine = (container.position as unknown as { end: { line: number } })
		.end.line;
	const spaced = (): Loose[] => [{ type: "text", value: " " }, comment];
	if (lastLine === line) {
		// The end of the container: after every other child, so after its comments as well.
		children.push(...spaced());
		return true;
	}
	const at = lineEndOffset(source, line);
	const index = children.findIndex(
		(child) =>
			child.position !== undefined && startOf(child) <= at && at < endOf(child),
	);
	const child = children[index];
	if (child === undefined || child.type !== "text") {
		return false;
	}
	const newlines = source.slice(startOf(child), at).split("\n").length - 1;
	const value = child.value as string;
	let split = -1;
	for (let seen = 0; seen <= newlines; seen++) {
		split = value.indexOf("\n", split + 1);
		if (split === -1) {
			return false;
		}
	}
	const before = value.slice(0, split).trimEnd();
	const after = value.slice(split);
	const pieces: Loose[] = [];
	if (before !== "") {
		pieces.push({ type: "text", value: before });
	}
	pieces.push(...spaced(), { type: "text", value: after });
	children.splice(index, 1, ...pieces);
	return true;
}

/** Writes an instance comment into the Markdown text. */
function instanceInText(
	tree: Root,
	source: string,
	target: IgnoreTarget,
	reason: string | undefined,
): IgnoreOutcome["status"] {
	const line = target.anchor.startLine;
	const container = containerOf(tree.children as unknown as Loose[], line);
	if (container === undefined) {
		return "unavailable";
	}
	const comments = commentsOn(container, line);
	let fit: { node: Loose; items: readonly SuppressionItem[] } | undefined;
	for (const { node } of comments) {
		const read = readInstanceComment(node.value as string);
		if (!read.ok) {
			continue;
		}
		if (read.items.some((item) => item.rule === target.ruleId)) {
			return "unchanged";
		}
		if (fit === undefined && sharedReason(read.items) === reason) {
			fit = { node, items: read.items };
		}
	}
	if (fit !== undefined) {
		setComment(
			fit.node,
			[...fit.items.map((item) => item.rule), target.ruleId],
			reason,
		);
	} else {
		const comment: Loose = {
			type: "html",
			value: `<!-- ${commentBody([target.ruleId], reason)} -->`,
		};
		if (!insertComment(container, line, source, comment)) {
			return "unavailable";
		}
	}
	markRewritten([container]);
	markAncestors(tree, container);
	return "applied";
}

/** Marks the ancestors of a node as rewritten, so the serializer does not copy them. */
function markAncestors(tree: Root, node: Loose): void {
	const path: Loose[] = [];
	const find = (list: readonly Loose[]): boolean => {
		for (const child of list) {
			if (child === node) {
				return true;
			}
			path.push(child);
			if (find(child.children ?? [])) {
				return true;
			}
			path.pop();
		}
		return false;
	};
	find(tree.children as unknown as Loose[]);
	markRewritten(path);
}

/** The YAML comment text of a line: after the first ` #` outside quotes. */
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

/**
 * Writes the YAML comment into a front matter's text, at the end of a line (1-based, relative to the
 * text). Returns the new text, or a status. The result must read as the same data, so a block
 * scalar (whose lines would swallow the comment) is refused.
 */
function yamlWithComment(
	source: string,
	line: number,
	target: IgnoreTarget,
	reason: string | undefined,
): { text: string } | { status: IgnoreOutcome["status"] } {
	const lines = source.split("\n");
	const current = lines[line - 1];
	if (current === undefined || current.trim() === "") {
		return { status: "unavailable" };
	}
	const comment = yamlCommentOf(current);
	let written: string;
	if (comment === undefined) {
		written = `${current.trimEnd()} # ${commentBody([target.ruleId], reason)}`;
	} else {
		const read = readYamlComment(comment.text);
		if (!read.ok) {
			return { status: "unavailable" };
		}
		if (read.items.some((item) => item.rule === target.ruleId)) {
			return { status: "unchanged" };
		}
		if (sharedReason(read.items) !== reason) {
			return { status: "unavailable" };
		}
		const rules = [...read.items.map((item) => item.rule), target.ruleId];
		written = `${current.slice(0, comment.at)}# ${commentBody(rules, reason)}`;
	}
	lines[line - 1] = written;
	const next = lines.join("\n");
	const before = parseDocument(source);
	const after = parseDocument(next);
	const same =
		after.errors.length === 0 &&
		JSON.stringify(after.toJS()) === JSON.stringify(before.toJS());
	return same ? { text: next } : { status: "unavailable" };
}

/** The relative line of an anchor in a block's front matter text. */
function frontLine(block: Loose, line: number): number {
	const front = block.frontMatter as { line: number };
	return line - ((block.position?.start.line as number) + 1 + front.line) + 1;
}

/** Writes the YAML comment form into the protocol's or a block's front matter. */
function instanceInYaml(
	place: Place,
	target: IgnoreTarget,
	reason: string | undefined,
): IgnoreOutcome["status"] {
	if (place.kind === "protocol-yaml") {
		const node = place.node;
		const relative =
			target.anchor.startLine - (node.position?.start.line as number);
		const next = yamlWithComment(
			node.value as string,
			relative,
			target,
			reason,
		);
		if ("status" in next) {
			return next.status;
		}
		node.value = next.text;
		markRewritten([node]);
		return "applied";
	}
	const block = (place as { node: Loose }).node;
	const front = block.frontMatter as {
		source: string;
		document?: Document;
		error?: string;
	};
	if (front.error !== undefined || front.document === undefined) {
		return "unavailable";
	}
	const next = yamlWithComment(
		front.source,
		frontLine(block, target.anchor.startLine),
		target,
		reason,
	);
	if ("status" in next) {
		return next.status;
	}
	const mutable = front as { source: string; document?: Document };
	mutable.source = next.text;
	mutable.document = parseDocument(next.text);
	markRewritten([block]);
	return "applied";
}

/** The `lint-ignore` list of a block's front matter, as a YAML sequence of the Document. */
function blockEntries(block: Loose): SuppressionItem[] | undefined {
	const front = block.frontMatter as { document?: Document; error?: string };
	if (front.error !== undefined) {
		return undefined;
	}
	const value = (front.document?.toJS() as Record<string, unknown> | null)?.[
		SUPPRESSION_KEY
	];
	if (value === undefined) {
		return [];
	}
	const read = readKey(value);
	return read.ok ? [...read.items] : undefined;
}

/** Writes the entries of the `lint-ignore` key (an empty list removes the key). */
function writeEntries(block: Loose, items: readonly SuppressionItem[]): void {
	const front = block.frontMatter as {
		document?: Document;
		source: string;
	};
	const document = (front.document ??= new Document({}));
	if (items.length === 0) {
		document.delete(SUPPRESSION_KEY);
		if (isMap(document.contents) && document.contents.items.length === 0) {
			front.document = undefined;
		}
	} else {
		if (!isMap(document.contents)) {
			document.contents = document.createNode({}) as never;
		}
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
): IgnoreOutcome["status"] {
	const block = (place as { node: Loose }).node;
	const entries = blockEntries(block);
	if (entries === undefined) {
		return "unavailable";
	}
	if (entries.some((entry) => entry.rule === target.ruleId)) {
		return "unchanged";
	}
	writeEntries(block, [
		...entries,
		reason === undefined
			? { rule: target.ruleId }
			: { rule: target.ruleId, reason },
	]);
	return "applied";
}

/** Adds the rule to the `lint-ignore` attribute of the agenda item's heading. */
function ignoreInAgendaItem(
	tree: Root,
	target: IgnoreTarget,
	reason: string | undefined,
): IgnoreOutcome["status"] {
	const heading = agendaHeading(
		tree.children as unknown as Loose[],
		target.anchor.offsets.start,
	);
	if (heading === undefined) {
		return "unavailable";
	}
	if (reason !== undefined && !isWritableValue(reason)) {
		return "unwritable-reason";
	}
	const attributes = (heading.attributes ??= { values: {}, flags: [] });
	const existing = readScopeAttributes(attributes);
	let rules = [target.ruleId];
	if (existing !== undefined) {
		if (!existing.ok) {
			return "unavailable";
		}
		if (existing.items.some((item) => item.rule === target.ruleId)) {
			return "unchanged";
		}
		if (sharedReason(existing.items) !== reason) {
			return "reason-conflict";
		}
		rules = [...existing.items.map((item) => item.rule), target.ruleId];
	}
	attributes.values[SUPPRESSION_KEY] = rules.join(",");
	if (reason === undefined) {
		delete attributes.values[REASON_KEY];
	} else {
		attributes.values[REASON_KEY] = reason;
	}
	markRewritten([heading]);
	markAncestors(tree, heading);
	return "applied";
}

/** The rule IDs left after removing one, with the shared reason. */
function without(
	items: readonly SuppressionItem[],
	rule: string,
): SuppressionItem[] {
	return items.filter((item) => item.rule !== rule);
}

/** Removes the rule from the instance comment or YAML comment of the anchor's line. */
function removeInstance(
	tree: Root,
	place: Place,
	target: IgnoreTarget,
): IgnoreOutcome["status"] {
	const line = target.anchor.startLine;
	if (place.kind === "protocol-yaml" || place.kind === "block-front") {
		return removeYaml(place, target);
	}
	const container = containerOf(tree.children as unknown as Loose[], line);
	if (container === undefined) {
		return "unavailable";
	}
	const children = container.children as Loose[];
	for (const { node } of commentsOn(container, line)) {
		const read = readInstanceComment(node.value as string);
		if (!read.ok || !read.items.some((item) => item.rule === target.ruleId)) {
			continue;
		}
		const rest = without(read.items, target.ruleId);
		if (rest.length > 0) {
			setComment(
				node,
				rest.map((item) => item.rule),
				sharedReason(rest),
			);
		} else {
			const index = children.indexOf(node);
			const before = children[index - 1];
			const dropBlank =
				before?.type === "text" && /^\s*$/u.test(before.value as string);
			children.splice(dropBlank ? index - 1 : index, dropBlank ? 2 : 1);
			trimBefore(children, dropBlank ? index - 1 : index);
		}
		markRewritten([container]);
		markAncestors(tree, container);
		return "applied";
	}
	return "unavailable";
}

/** Drops the blank at the end of the text before a removed comment. */
function trimBefore(children: Loose[], index: number): void {
	const before = children[index - 1];
	if (before?.type === "text") {
		before.value = (before.value as string).replace(/[ \t]+$/u, "");
	}
}

/** Removes the rule from a YAML comment. */
function removeYaml(
	place: Place,
	target: IgnoreTarget,
): IgnoreOutcome["status"] {
	const edit = (source: string, line: number): string | undefined => {
		const lines = source.split("\n");
		const current = lines[line - 1];
		if (current === undefined) {
			return undefined;
		}
		const comment = yamlCommentOf(current);
		if (comment === undefined) {
			return undefined;
		}
		const read = readYamlComment(comment.text);
		if (!read.ok || !read.items.some((item) => item.rule === target.ruleId)) {
			return undefined;
		}
		const rest = without(read.items, target.ruleId);
		lines[line - 1] =
			rest.length === 0
				? current.slice(0, comment.at).trimEnd()
				: `${current.slice(0, comment.at)}# ${commentBody(
						rest.map((item) => item.rule),
						sharedReason(rest),
					)}`;
		return lines.join("\n");
	};
	if (place.kind === "protocol-yaml") {
		const node = place.node;
		const next = edit(
			node.value as string,
			target.anchor.startLine - (node.position?.start.line as number),
		);
		if (next === undefined) {
			return "unavailable";
		}
		node.value = next;
		markRewritten([node]);
		return "applied";
	}
	const block = (place as { node: Loose }).node;
	const front = block.frontMatter as { source: string; document?: Document };
	const next = edit(front.source, frontLine(block, target.anchor.startLine));
	if (next === undefined) {
		return "unavailable";
	}
	front.source = next;
	front.document = parseDocument(next);
	markRewritten([block]);
	return "applied";
}

/** Removes the rule from the innermost heading or item attribute, or a block's key. */
function removeScope(
	tree: Root,
	target: IgnoreTarget,
): IgnoreOutcome["status"] {
	const offset = target.anchor.offsets.start;
	if (target.suppression?.scope === "block") {
		const block = blockAt(tree.children as unknown as Loose[], offset);
		if (block === undefined) {
			return "unavailable";
		}
		const entries = blockEntries(block);
		if (
			entries === undefined ||
			!entries.some((e) => e.rule === target.ruleId)
		) {
			return "unavailable";
		}
		writeEntries(block, without(entries, target.ruleId));
		return "applied";
	}
	let found: Loose | undefined;
	const walk = (list: readonly Loose[]): void => {
		for (const node of list) {
			if (!covers(node, offset)) {
				continue;
			}
			if (node.type === "heading" || node.type === "listItem") {
				const read = readScopeAttributes(node.attributes);
				if (
					read?.ok === true &&
					read.items.some((item) => item.rule === target.ruleId)
				) {
					// The innermost wins; headings cover only their own line, so check the scope below.
					found = node;
				}
			}
			walk(node.children ?? []);
		}
	};
	walk(tree.children as unknown as Loose[]);
	const heading = found ?? scopeHeading(tree, target);
	if (heading === undefined) {
		return "unavailable";
	}
	const attributes = heading.attributes as NonNullable<Loose["attributes"]>;
	const read = readScopeAttributes(attributes);
	if (read?.ok !== true) {
		return "unavailable";
	}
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
		delete heading.attributes;
	}
	markRewritten([heading]);
	markAncestors(tree, heading);
	return "applied";
}

/** The heading whose scope holds the anchor and that ignores the rule (a heading covers its section). */
function scopeHeading(tree: Root, target: IgnoreTarget): Loose | undefined {
	const offset = target.anchor.offsets.start;
	let found: Loose | undefined;
	const walk = (nodes: readonly Loose[]): void => {
		nodes.forEach((node, index) => {
			if (node.type === "block" && covers(node, offset)) {
				walk(node.children ?? []);
			}
			if (node.type !== "heading") {
				return;
			}
			const read = readScopeAttributes(node.attributes);
			if (
				read?.ok !== true ||
				!read.items.some((i) => i.rule === target.ruleId)
			) {
				return;
			}
			const next = headingScopeEnd(nodes as unknown as Marked[], index);
			const end =
				next < nodes.length ? startOf(nodes[next] as Loose) : Infinity;
			if (startOf(node) <= offset && offset < end) {
				found = node;
			}
		});
	};
	walk(tree.children as unknown as Loose[]);
	return found;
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
	const reason = action === "remove" ? undefined : cleanReason(input.reason);
	const source = input.ytext.toString();
	let status: IgnoreOutcome["status"] = "unavailable";
	const edit = (tree: Root): Root => {
		const place = placeOf(tree, target.anchor.offsets.start);
		if (action === "remove") {
			status =
				target.suppression?.scope === "instance"
					? removeInstance(tree, place, target)
					: removeScope(tree, target);
		} else if (action === "agenda-item") {
			status =
				place.kind === "text"
					? ignoreInAgendaItem(tree, target, reason)
					: "unavailable";
		} else if (action === "block") {
			status =
				place.kind === "raw-body"
					? ignoreInBlock(place, target, reason)
					: "unavailable";
		} else if (place.kind === "text") {
			status = instanceInText(tree, source, target, reason);
		} else if (place.kind === "raw-body") {
			status = "unavailable";
		} else {
			status = instanceInYaml(place, target, reason);
		}
		return tree;
	};
	try {
		applyStructuredEdit(input.ytext, edit, input.origin, input.registry);
	} catch {
		return { status: "failed" };
	}
	return { status };
}
