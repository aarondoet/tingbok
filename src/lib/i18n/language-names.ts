/** The languages a form offers a text in, each by its own name: "Deutsch", "français". */
export function namedLanguages(
	tags: readonly string[],
): { tag: string; label: string }[] {
	return tags.map((tag) => ({
		tag,
		label: new Intl.DisplayNames([tag], { type: "language" }).of(tag)!,
	}));
}
