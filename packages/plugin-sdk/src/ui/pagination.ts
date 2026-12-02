/** The pages a `Pagination` shows. */

/** A page number, or a gap standing for the pages left out. */
export type PageItem = number | "gap";

/** How many items show once the pages do not all fit: first, gap, three, gap, last. */
const SLOTS = 7;

/**
 * The first and the last page, the current page with one neighbour on each side, and gaps for
 * the pages left out. The list always has seven items once there are more than seven pages, so
 * the controls do not jump while paging; a gap never stands for a single page.
 */
export function pageItems(current: number, total: number): PageItem[] {
	if (total <= SLOTS) {
		return Array.from({ length: Math.max(total, 0) }, (_, i) => i + 1);
	}
	const page = Math.min(Math.max(current, 1), total);
	// Near an end the window widens, so that a gap never hides just one page.
	if (page <= 4) return [1, 2, 3, 4, 5, "gap", total];
	if (page >= total - 3) {
		return [1, "gap", total - 4, total - 3, total - 2, total - 1, total];
	}
	return [1, "gap", page - 1, page, page + 1, "gap", total];
}
