/*
 * The page's reload when the plugins changed under it (SPEC §8.2; P3-9). The runtime of a page is
 * built from the plugins enabled when the page was loaded; a later navigation that carries another
 * activation epoch reloads the page, so the runtime matches the enablement.
 */

/** The page the reload applies to (`window.location` in the browser). */
export type ReloadablePage = { reload(): void };

/** Reloads `page` when the epoch moved on since the runtime was built. Returns whether it reloaded. */
export function reloadIfStale(
	loaded: number,
	current: number,
	page: ReloadablePage,
): boolean {
	if (current === loaded) return false;
	page.reload();
	return true;
}
