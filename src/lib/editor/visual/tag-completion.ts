/*
 * The `#tag` completion of the visual editor: the word after a `#` that starts a word, the tags it can
 * complete to, and the edit that puts a chosen tag in its place. The source editor completes the same
 * words with the same boundary (`tagSource` in `source/autocomplete.ts`).
 *
 * Pure: the functions take the Markdown of one block and offsets in it.
 */

/** A `#` word before the caret: where the `#` is, where the caret is, and the letters typed after it. */
export interface TagContext {
	readonly from: number;
	readonly to: number;
	readonly typed: string;
}

/** The `#word` ending at the caret, when the `#` starts a word (not a word, a path or a fragment). */
export function tagContextAt(
	source: string,
	offset: number,
): TagContext | undefined {
	const before = source.slice(0, offset);
	const match = /#[\p{L}\p{N}_-]*$/u.exec(before);
	if (match === null) return undefined;
	const from = match.index;
	const previous = from > 0 ? before.slice(from - 1, from) : "";
	if (/[\p{L}\p{N}_&#/]/u.test(previous)) return undefined;
	return { from, to: offset, typed: match[0].slice(1) };
}

/** The distinct tags that start with what is typed (ignoring case), sorted. */
export function tagOptions(tags: readonly string[], typed: string): string[] {
	const start = typed.toLowerCase();
	return [...new Set(tags)]
		.sort()
		.filter((tag) => tag.toLowerCase().startsWith(start));
}

/**
 * The source with the typed `#word` (from the `#` to the caret at `offset`) replaced by `#name`, and the
 * caret after the new tag.
 */
export function completeTag(
	source: string,
	context: TagContext,
	offset: number,
	name: string,
): { source: string; caret: number } {
	return {
		source: `${source.slice(0, context.from)}#${name}${source.slice(offset)}`,
		caret: context.from + 1 + name.length,
	};
}
