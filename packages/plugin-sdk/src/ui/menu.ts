/** Lets the items of a `Dropdown` close their menu. */
import { getContext, setContext } from "svelte";

const KEY = Symbol("tingbok.ui.menu");

export function setMenu(close: () => void): void {
	setContext(KEY, close);
}

export function getMenu(): (() => void) | undefined {
	return getContext<(() => void) | undefined>(KEY);
}

/** The enabled items of a menu, in order. */
export function menuItems(menu: HTMLElement): HTMLElement[] {
	return [
		...menu.querySelectorAll<HTMLElement>(
			'[role="menuitem"]:not([aria-disabled="true"]):not(:disabled)',
		),
	];
}
