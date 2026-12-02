/** The logic behind `Combobox`: options, filtering and moving through the list. */

/** One choice: `value` is what a form sends, `label` what people see. */
export type ComboboxOption = {
	value: string;
	label: string;
	disabled?: boolean;
};

/** Loads the options matching a text; `signal` aborts when a newer text replaces it. */
export type ComboboxSearch = (
	query: string,
	signal: AbortSignal,
) => Promise<readonly ComboboxOption[]>;

/** The options whose label contains the text, ignoring case and surrounding spaces. */
export function filterOptions(
	options: readonly ComboboxOption[],
	query: string,
): readonly ComboboxOption[] {
	const needle = query.trim().toLocaleLowerCase();
	if (needle === "") return options;
	return options.filter((option) =>
		option.label.toLocaleLowerCase().includes(needle),
	);
}

/**
 * The next enabled option from `from` in direction `step` (1 or -1), wrapping around; -1 if none
 * is enabled. From -1, moving down starts at the first option and moving up at the last.
 */
export function moveActive(
	options: readonly ComboboxOption[],
	from: number,
	step: 1 | -1,
): number {
	const count = options.length;
	let index = from === -1 && step === -1 ? count : from;
	for (let tries = 0; tries < count; tries++) {
		index = (index + step + count) % count;
		if (!options[index]!.disabled) return index;
	}
	return -1;
}
