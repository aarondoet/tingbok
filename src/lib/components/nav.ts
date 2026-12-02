import { resolve } from "$app/paths";
import { m } from "#lib/i18n/generated/messages.js";
import type { NavItem } from "./shell.ts";

/** Whether `pathname` is `href` or lies below it (the start page matches only itself). */
export const isCurrent = (href: string, pathname: string): boolean =>
	pathname === href || (!href.endsWith("/") && pathname.startsWith(`${href}/`));

/**
 * The main navigation of the app shell, with the current page marked. Core sections append their
 * entries here; plugins will add theirs through the `nav.main` slot.
 */
export function mainNav(pathname: string): NavItem[] {
	const items = [{ label: m.shell_home(), href: resolve("/(app)") }];
	return items.map((item) => ({
		...item,
		current: isCurrent(item.href, pathname),
	}));
}
