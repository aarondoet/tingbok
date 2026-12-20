/*
 * The search of the documentation: one entry per section, matched by every word of the query. The browser runs
 * it on the index it loads (`/docs/index.json`), the server on the results page that works without JavaScript.
 *
 * Pure and isomorphic.
 */

/** One section of a page. */
export interface DocsSearchEntry {
	/** The address of the section. */
	readonly href: string;
	/** The page's title. */
	readonly page: string;
	/** The section's heading; none for the text before the first heading. */
	readonly heading?: string;
	readonly text: string;
}

/** A section that matches, with an excerpt around the first match. */
export interface DocsSearchHit {
	readonly href: string;
	readonly page: string;
	readonly heading?: string;
	readonly excerpt: string;
}

/** Lower case without accents, unit by unit, so that positions stay those of the text. */
function fold(text: string): string {
	return text
		.split("")
		.map((unit) => unit.normalize("NFD").charAt(0).toLowerCase().charAt(0))
		.join("");
}

/** The length of an excerpt, and how much of it comes before the match. */
const EXCERPT = 160;
const BEFORE = 40;

function excerptOf(text: string, at: number): string {
	// Start at a word, not in the middle of one.
	const wanted = Math.max(0, at - BEFORE);
	const start = wanted === 0 ? 0 : text.indexOf(" ", wanted) + 1;
	const end = start + EXCERPT;
	return `${start > 0 ? "… " : ""}${text.slice(start, end).trim()}${end < text.length ? " …" : ""}`;
}

/**
 * The sections that contain every word of the query, best first: words in the page's title count most, then
 * the heading, then the text. Sections that count the same keep the order of the documentation.
 */
export function searchDocs(
	entries: readonly DocsSearchEntry[],
	query: string,
	limit = 20,
): DocsSearchHit[] {
	const words = fold(query).split(/\s+/).filter(Boolean);
	if (words.length === 0) return [];
	const scored = entries.flatMap((entry) => {
		const page = fold(entry.page);
		const heading = fold(entry.heading ?? "");
		const text = fold(entry.text);
		let score = 0;
		for (const word of words) {
			const points =
				(page.includes(word) ? 4 : 0) +
				(heading.includes(word) ? 3 : 0) +
				(text.includes(word) ? 1 : 0);
			if (points === 0) return [];
			score += points;
		}
		const at = Math.max(0, text.indexOf(words[0]!));
		return [{ entry, score, at }];
	});
	return scored
		.sort((a, b) => b.score - a.score)
		.slice(0, limit)
		.map(({ entry: { href, page, heading, text }, at }) => ({
			href,
			page,
			heading,
			excerpt: excerptOf(text, at),
		}));
}
