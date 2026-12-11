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
