/*
 * Autocompletion in the source editor: the block type names and shorthand names at the start of a
 * line, and the IDs of the protocol's blocks after `[[`. Other sources (`@person`, `#tag`, and the
 * plugins' own) come in through the caller, so they arrive with the tasks that own their data.
 */
import type {
	CompletionContext,
	CompletionResult,
} from "@codemirror/autocomplete";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";

/** The names a registration answers to: its block type and aliases. */
function namesOf(registry: SyntaxRegistry): string[] {
	const names = new Set<string>();
	for (const { contribution } of registry.registrations) {
		if (contribution.lang !== undefined) names.add(contribution.lang);
		for (const alias of contribution.aliases ?? []) names.add(alias);
	}
	return [...names].sort();
}

/** Block type and shorthand names, offered while the typed word is the first on its line. */
export function blockNameSource(
	registry: SyntaxRegistry,
): (context: CompletionContext) => CompletionResult | null {
	const names = namesOf(registry);
	return (context: CompletionContext): CompletionResult | null => {
		const line = context.state.doc.lineAt(context.pos);
		const typed = line.text.slice(0, context.pos - line.from);
		if (!/^[A-Za-z][\w-]*$/.test(typed)) return null;
		return {
			from: line.from,
			options: names.map((label) => ({ label, type: "keyword" })),
			validFor: /^[A-Za-z][\w-]*$/,
		};
	};
}

/** The `id:` values of the document's blocks, the targets of `[[ID]]`. */
export function idsIn(text: string): string[] {
	const ids = new Set<string>();
	for (const match of text.matchAll(/^id:[ \t]*"?([^"\s]+)"?[ \t]*$/gm)) {
		ids.add(match[1]!);
	}
	return [...ids].sort();
}

/** The block IDs of the document, offered after `[[`. */
export const wikiIdSource: (
	context: CompletionContext,
) => CompletionResult | null = (
	context: CompletionContext,
): CompletionResult | null => {
	const open = context.matchBefore(/\[\[[^\]\s]*$/);
	if (open === null) return null;
	return {
		from: open.from + 2,
		options: idsIn(context.state.doc.toString()).map((label) => ({
			label,
			type: "text",
		})),
	};
};
