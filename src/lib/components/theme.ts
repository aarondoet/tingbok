/**
 * The theme choice, kept only in this browser's localStorage (never sent to the server). The
 * inline script in `app.html` applies a stored choice before the first paint; these helpers serve
 * the theme toggle.
 */

export type ThemeChoice = "light" | "dark" | "system";

/** The localStorage key, also read by the inline script in `app.html`. */
export const THEME_KEY = "theme";

type ThemeStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The browser's localStorage, or undefined when it is unavailable or blocked. */
export function browserStorage(): ThemeStorage | undefined {
	try {
		return globalThis.localStorage;
	} catch {
		return undefined;
	}
}

/** The stored choice; `system` when nothing (valid) is stored or storage is unavailable. */
export function readTheme(storage = browserStorage()): ThemeChoice {
	try {
		const value = storage?.getItem(THEME_KEY);
		return value === "light" || value === "dark" ? value : "system";
	} catch {
		return "system";
	}
}

/** Applies a choice to the page: `data-theme` for light or dark, nothing for system. */
export function applyTheme(
	choice: ThemeChoice,
	root: { dataset: DOMStringMap } = document.documentElement,
): void {
	if (choice === "system") delete root.dataset.theme;
	else root.dataset.theme = choice;
}

/** Stores and applies a choice; storage failures only lose the memory, not the change. */
export function writeTheme(
	choice: ThemeChoice,
	storage = browserStorage(),
	root?: { dataset: DOMStringMap },
): void {
	try {
		if (choice === "system") storage?.removeItem(THEME_KEY);
		else storage?.setItem(THEME_KEY, choice);
	} catch {
		// Storage is full or blocked: the theme still changes for this page.
	}
	applyTheme(choice, root);
}
