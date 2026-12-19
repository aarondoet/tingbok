/*
 * Autocompletion in the source editor: the block type names and shorthand names at the start of a
 * line, the IDs of the protocol's blocks after `[[`, and the people of the directory after `@`. The
 * tag and the plugins' own sources come in through the caller, with the tasks that own their data.
 */
import type {
	CompletionContext,
	CompletionResult,
} from "@codemirror/autocomplete";
import type { DirectoryEntry } from "#lib/syntax/lint.ts";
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

/**
 * The `@person` completion: the handles of the people directory, offered after an `@` that starts a
 * word. Archived people are not suggested (they still resolve in existing text). An `@` inside a word,
 * as in an address, is not a mention and is not completed.
 */
export function personSource(
	directory: readonly DirectoryEntry[],
): (context: CompletionContext) => CompletionResult | null {
	const names = [
		...new Set(
			directory
				.filter((entry) => entry.archived !== true)
				.map((entry) => entry.name),
		),
	].sort();
	return (context: CompletionContext): CompletionResult | null => {
		const mention = context.matchBefore(/@[\p{L}\p{N}_.-]*$/u);
		if (mention === null) return null;
		const before =
			mention.from > 0
				? context.state.sliceDoc(mention.from - 1, mention.from)
				: "";
		if (/[\p{L}\p{N}_]/u.test(before)) return null;
		return {
			from: mention.from,
			options: names.map((name) => ({ label: `@${name}`, type: "text" })),
			validFor: /^@[\p{L}\p{N}_.-]*$/u,
		};
	};
}

/**
 * The `#tag` completion: the tags of the protocols the reader may read internally, offered after a `#`
 * that starts a word. A `#` inside a word, a path or a fragment is not a tag and is not completed (the
 * same boundary as the inline grammar).
 */
export function tagSource(
	tags: readonly string[],
): (context: CompletionContext) => CompletionResult | null {
	const names = [...new Set(tags)].sort();
	return (context: CompletionContext): CompletionResult | null => {
		const tag = context.matchBefore(/#[\p{L}\p{N}_-]*$/u);
		if (tag === null) return null;
		const before =
			tag.from > 0 ? context.state.sliceDoc(tag.from - 1, tag.from) : "";
		if (/[\p{L}\p{N}_&#/]/u.test(before)) return null;
		return {
			from: tag.from,
			options: names.map((name) => ({ label: `#${name}`, type: "text" })),
			validFor: /^#[\p{L}\p{N}_-]*$/u,
		};
	};
}
