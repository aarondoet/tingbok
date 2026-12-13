/*
 * Which lines are shorthand, and what they expand to (the expander itself is `expand()`, shared with
 * the visual editor). Pure: the caller passes the context, with the clock.
 */
import { type ExpandResult, expand } from "#lib/syntax/expand.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";

/**
 * The shorthand type a line starts with, when the registry has one by that name. The first word
 * counts, without its waiting mark (`todo?`); a line that starts with anything else is not shorthand.
 */
export function shorthandNameOf(
	line: string,
	registry: SyntaxRegistry,
): string | undefined {
	const word = /^[^\s:]+/.exec(line)?.[0];
	if (word === undefined) return undefined;
	const name = word.endsWith("?") ? word.slice(0, -1) : word;
	return registry.abbreviationFor(name) === undefined ? undefined : name;
}

/** The expansion of a line that starts with a shorthand type; undefined for any other line. */
export function expandLine(
	line: string,
	registry: SyntaxRegistry,
	context: Parameters<typeof expand>[2],
): ExpandResult | undefined {
	if (shorthandNameOf(line, registry) === undefined) return undefined;
	return expand(line, registry, context);
}

/** The ghost text: the canonical text of the expansion, on one line. */
export function ghostTextOf(text: string): string {
	return text.split("\n").join(" ↵ ");
}

/**
 * The ghost preview of a line: its expansion as ghost text, or undefined when the line is not
 * shorthand or does not expand (a failed expansion shows its reason only when it is run).
 */
export function ghostOfLine(
	line: string,
	registry: SyntaxRegistry,
	context: Parameters<typeof expand>[2],
): string | undefined {
	const result = expandLine(line, registry, context);
	if (result === undefined || !result.ok) return undefined;
	return ghostTextOf(result.text);
}
