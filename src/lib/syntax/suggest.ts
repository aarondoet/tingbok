/*
 * Replacement suggestions for the "Replace with …" quick fixes: ranks candidates
 * against a value that did not match, so that a fix list offers the likely intended value and
 * nothing unrelated.
 *
 * Ranking, best first: an exact case-insensitive match; a case-insensitive prefix (the candidate
 * starts with the value); then a Damerau–Levenshtein distance of at most 1 for values up to four
 * characters and at most 2 for longer ones. Within the distance tier, nearer candidates come first;
 * otherwise ties keep the caller's candidate order. At most `max` candidates are returned, and none
 * when nothing is close enough.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */

/** The options of `suggestReplacements`. */
export interface SuggestOptions {
	/** The most candidates to return. The quick fixes use five. */
	readonly max: number;
}

/** Values up to this many characters tolerate one edit; longer values tolerate two. */
const SHORT_VALUE_LENGTH = 4;

/** The tolerated Damerau–Levenshtein distance of a value of this length. */
export function maxDistanceFor(length: number): number {
	return length <= SHORT_VALUE_LENGTH ? 1 : 2;
}

/** The characters of a text, by code point (a surrogate pair is one character). */
function charsOf(text: string): string[] {
	return Array.from(text);
}

/**
 * The Damerau–Levenshtein distance of two texts (the unrestricted form: transpositions of adjacent
 * characters count as one edit, and a substring may be edited again after a transposition).
 */
export function damerauLevenshtein(a: string, b: string): number {
	const left = charsOf(a);
	const right = charsOf(b);
	const rows = left.length + 2;
	const columns = right.length + 2;
	const maxDistance = left.length + right.length;
	// `last` gives, per character, the last row where it occurred in `left`.
	const last = new Map<string, number>();
	const table: number[][] = [];
	for (let row = 0; row < rows; row++) {
		table.push(new Array<number>(columns).fill(0));
	}
	const at = (row: number, column: number): number =>
		(table[row] as number[])[column] as number;
	const set = (row: number, column: number, value: number): void => {
		(table[row] as number[])[column] = value;
	};
	set(0, 0, maxDistance);
	for (let row = 0; row <= left.length; row++) {
		set(row + 1, 0, maxDistance);
		set(row + 1, 1, row);
	}
	for (let column = 0; column <= right.length; column++) {
		set(0, column + 1, maxDistance);
		set(1, column + 1, column);
	}
	for (let row = 1; row <= left.length; row++) {
		let lastMatchColumn = 0;
		for (let column = 1; column <= right.length; column++) {
			const leftChar = left[row - 1] as string;
			const rightChar = right[column - 1] as string;
			const previousRow = last.get(rightChar) ?? 0;
			const previousColumn = lastMatchColumn;
			let cost = 1;
			if (leftChar === rightChar) {
				cost = 0;
				lastMatchColumn = column;
			}
			set(
				row + 1,
				column + 1,
				Math.min(
					at(row, column) + cost,
					at(row + 1, column) + 1,
					at(row, column + 1) + 1,
					at(previousRow, previousColumn) +
						(row - previousRow - 1) +
						1 +
						(column - previousColumn - 1),
				),
			);
		}
		last.set(left[row - 1] as string, row);
	}
	return at(left.length + 1, right.length + 1);
}

/** The rank of a candidate against a value: 0 exact, 1 prefix, 2 close by distance; `undefined` if none. */
function rankOf(
	value: string,
	candidate: string,
): { tier: number; distance: number } | undefined {
	const folded = value.toLowerCase();
	const target = candidate.toLowerCase();
	if (target === folded) {
		return { tier: 0, distance: 0 };
	}
	if (target.startsWith(folded)) {
		return { tier: 1, distance: 0 };
	}
	const distance = damerauLevenshtein(folded, target);
	if (distance <= maxDistanceFor(charsOf(folded).length)) {
		return { tier: 2, distance };
	}
	return undefined;
}

/**
 * The candidates that a replacement fix offers for `value`, best first, at most `options.max` of
 * them. Duplicate candidates are offered once. An empty value gets no suggestion, because every
 * candidate would be a prefix of it.
 */
export function suggestReplacements(
	value: string,
	candidates: readonly string[],
	options: SuggestOptions,
): string[] {
	if (value === "") {
		return [];
	}
	const seen = new Set<string>();
	const ranked: {
		candidate: string;
		tier: number;
		distance: number;
		index: number;
	}[] = [];
	candidates.forEach((candidate, index) => {
		if (seen.has(candidate)) {
			return;
		}
		seen.add(candidate);
		const rank = rankOf(value, candidate);
		if (rank !== undefined) {
			ranked.push({ candidate, index, ...rank });
		}
	});
	ranked.sort(
		(a, b) => a.tier - b.tier || a.distance - b.distance || a.index - b.index,
	);
	return ranked
		.slice(0, Math.max(0, options.max))
		.map((item) => item.candidate);
}
