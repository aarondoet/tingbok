import { resolve } from "$app/paths";
import { m } from "#lib/i18n/generated/messages.js";
import type { NavItem } from "./shell.ts";

/** Whether `pathname` is `href` or lies below it (the start page matches only itself). */
export const isCurrent = (href: string, pathname: string): boolean =>
	pathname === href || (!href.endsWith("/") && pathname.startsWith(`${href}/`));

/**
 * The main navigation of the app shell, with the current page marked. Core sections append their
 * entries here; the entries of enabled plugins (`navItem`) follow, in their order.
 */
export function mainNav(
	pathname: string,
	pluginItems: readonly { label: string; href: string }[] = [],
): NavItem[] {
	const items = [
		{ label: m.shell_home(), href: resolve("/(app)") },
		...pluginItems,
	];
	return items.map((item) => ({
		...item,
		current: isCurrent(item.href, pathname),
	}));
}
