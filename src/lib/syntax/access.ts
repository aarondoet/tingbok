/*
 * The public version of a protocol text. `redactInternal` replaces each outermost internal scope
 * with one placeholder at its position: a fence `internal` whose only key is the public title. The
 * result is valid protocol syntax, so the public version parses, previews and exports like any other
 * text, and it holds no internal text. Redaction is pure and idempotent, and the size of a scope does
 * not show in its placeholder.
 *
 * A list item (or a nested fence) is replaced from the start of its line, so the placeholder is
 * written at column 0 as a block of its own. That ends the list around it, which is the only way to
 * keep the placeholder a block. A heading scope runs over the siblings up to the next heading of the
 * same or a higher level, as in the source.
 *
 * Anchors of the placeholders are `internal-<n>`, where `n` is the scope's ordinal in the protocol.
 * They never come from internal text.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type { Root } from "mdast";
import { stringify } from "yaml";
import {
	firstUnclosedOffset,
	INTERNAL_LANG,
	outermostScopes,
	publicTitleOf,
	type ScopeSpan,
} from "./internal.ts";
import type { Diagnostic } from "./diagnostics.ts";
import { type LintOptions, lintRoot } from "./lint.ts";
import { parse } from "./parse.ts";

/** A node with a source position, as the redaction reads it. */
interface Located {
	readonly type: string;
	readonly position?: {
		readonly start: { readonly offset?: number };
		readonly end: { readonly offset?: number };
	};
}

/** The anchor of the scope with the given ordinal (1-based). */
export function internalAnchor(ordinal: number): string {
	return `internal-${ordinal}`;
}

/**
 * The placeholder of a scope: an `internal` fence with its public title as front matter, or no front
 * matter when the scope has no title. It never depends on the scope's text.
 */
export function placeholderText(title: string | undefined): string {
	const frontMatter =
		title === undefined
			? ""
			: `---\n${stringify({ title }, { lineWidth: 0 })}---\n`;
	return `\`\`\`${INTERNAL_LANG}\n${frontMatter}\`\`\``;
}

/** The offset of a node's first character in the text. Every node of a parse has a position. */
function startOf(node: Located): number {
	return (node.position as NonNullable<Located["position"]>).start
		.offset as number;
}

/** The offset just after a node's last character in the text. */
function endOf(node: Located): number {
	return (node.position as NonNullable<Located["position"]>).end
		.offset as number;
}

/**
 * Where a scope's replacement starts: a list item or a nested fence starts its line, when only
 * indentation stands before it; anything else starts where the node starts.
 */
function replacementStart(span: ScopeSpan, text: string): number {
	const first = span.first as unknown as Located;
	const offset = startOf(first);
	if (first.type !== "listItem" && first.type !== "code") {
		return offset;
	}
	const lineStart = offset === 0 ? 0 : text.lastIndexOf("\n", offset - 1) + 1;
	return /^[ \t]*$/.test(text.slice(lineStart, offset)) ? lineStart : offset;
}

/** How many passes a redaction may take to become stable before it fails closed. */
const MAX_PASSES = 8;

/**
 * The public version of a text: every outermost internal scope replaced by its placeholder, and the
 * result redacted again until it no longer changes. Joining the public pieces can put a new internal
 * marker next to a placeholder, and only a stable text is its own redaction, so the result is
 * idempotent. `tree` is the parse of `text` (it is parsed when omitted); it must come from the same
 * text.
 */
export function redactInternal(text: string, tree: Root = parse(text)): string {
	return stableRedaction(redactOnce(text, tree), text);
}

/**
 * Redacts a text again until a pass changes nothing. A text that does not settle within the passes
 * is hidden as one placeholder (fail closed). `text` is the input of the first pass, for the trailing
 * newline of the fallback.
 */
export function stableRedaction(
	text: string,
	original: string,
	passes = MAX_PASSES,
): string {
	let current = text;
	for (let pass = 0; pass < passes; pass++) {
		const next = redactOnce(current);
		if (next === current) {
			return current;
		}
		current = next;
	}
	const trailing = original.endsWith("\n") ? "\n" : "";
	return `${placeholderText(undefined)}${trailing}`;
}

/** One pass of redaction: every outermost internal scope of `text` replaced by its placeholder. */
function redactOnce(text: string, tree: Root = parse(text)): string {
	const scopes = outermostScopes(tree);
	if (scopes.length === 0) {
		return text;
	}
	// The public pieces and the placeholders, separated by blank lines as the canonical form has them.
	const pieces: string[] = [];
	const openAt = firstUnclosedOffset(tree);
	let at = 0;
	for (const span of scopes) {
		pushPublic(pieces, text.slice(at, replacementStart(span, text)));
		pieces.push(placeholderText(publicTitleOf(span.first)));
		if (
			openAt !== undefined &&
			endOf(span.last as unknown as Located) > openAt
		) {
			// An unclosed internal fence runs to the end of the text (fail closed).
			at = text.length;
			break;
		}
		at = endOf(span.last as unknown as Located);
	}
	pushPublic(pieces, text.slice(at));
	const trailing = text.endsWith("\n") ? "\n" : "";
	return `${pieces.join("\n\n")}${trailing}`;
}

/** Adds the public text between two placeholders, without the blank lines around it. */
function pushPublic(pieces: string[], chunk: string): void {
	const trimmed = chunk.replace(/^\n+/, "").replace(/\n+$/, "");
	if (trimmed !== "") {
		pieces.push(trimmed);
	}
}

/** The anchor and public title of every scope of a protocol, in document order. */
export function scopeAnchors(
	tree: Root,
): { readonly anchor: string; readonly title: string | undefined }[] {
	return outermostScopes(tree).map((span, index) => ({
		anchor: internalAnchor(index + 1),
		title: publicTitleOf(span.first),
	}));
}

/**
 * The diagnostics a reader of the public version gets: the lint of `redactInternal`'s output (§4.17),
 * so anchors and line numbers refer to the public text, and no suppression inside an internal scope
 * is read. The result is computed from the text each time.
 */
export function lintPublicVersion(
	text: string,
	options: LintOptions,
): Diagnostic[] {
	const parseOptions = options.registry.parseOptions;
	const publicText = redactInternal(text, parse(text, parseOptions));
	return lintRoot(parse(publicText, parseOptions), publicText, options);
}
