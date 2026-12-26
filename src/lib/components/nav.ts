import { resolve } from "$app/paths";
import { type AdminSectionId } from "#lib/admin-sections.ts";
import { m } from "#lib/i18n/generated/messages.js";
import type { DocsGroup } from "#lib/docs/library.ts";
import type { NavItem } from "./shell.ts";

/** Whether `pathname` is `href` or lies below it (the start page matches only itself). */
export const isCurrent = (href: string, pathname: string): boolean =>
	pathname === href || (!href.endsWith("/") && pathname.startsWith(`${href}/`));

/** A link before its current state is known. */
type Link = { label: string; href: string; icon?: string };

/**
 * The absolute path of a link as the browser follows it from `pathname`. While the server renders,
 * `resolve()` gives page-relative URLs (`./settings`), so they are compared as the browser reads them.
 */
const pathOf = (href: string, pathname: string): string =>
	new URL(href, new URL(pathname, "http://localhost")).pathname;

const markCurrent = (links: readonly Link[], pathname: string): NavItem[] =>
	links.map((link) => ({
		...link,
		current: isCurrent(pathOf(link.href, pathname), pathname),
	}));

/**
 * The main navigation of the app shell, with the current page marked: the start page, the protocols
 * (for signed-in users, who may read them), then the entries of enabled plugins (`pluginItems`), in
 * their order.
 */
export function mainNav(
	pathname: string,
	{
		pluginItems = [],
		signedIn = false,
	}: { pluginItems?: readonly Link[]; signedIn?: boolean } = {},
): NavItem[] {
	const links: Link[] = [{ label: m.shell_home(), href: resolve("/(app)") }];
	if (signedIn) {
		links.push({
			label: m.protocols_title(),
			href: resolve("/(app)/protocols"),
		});
	}
	return markCurrent([...links, ...pluginItems], pathname);
}

/** The less used sections of the "More" menu: the meeting types, for signed-in users. */
export function moreNav(pathname: string, signedIn: boolean): NavItem[] {
	if (!signedIn) return [];
	return markCurrent(
		[
			{
				label: m.meeting_types_title(),
				href: resolve("/(app)/meeting-types"),
			},
		],
		pathname,
	);
}

/** The page of an administration section. */
function adminPage(id: AdminSectionId): Link {
	switch (id) {
		case "plugins":
			return {
				label: m.admin_plugins_title(),
				href: resolve("/(app)/admin/plugins"),
			};
		case "permissions":
			return {
				label: m.permissions_overview_title(),
				href: resolve("/(app)/admin/permissions"),
			};
		case "audit":
			return { label: m.audit_title(), href: resolve("/(app)/admin/audit") };
		case "seo":
			return { label: m.seo_admin_title(), href: resolve("/(app)/admin/seo") };
		case "templates":
			return {
				label: m.admin_templates_title(),
				href: resolve("/(app)/admin/templates"),
			};
		case "attachments":
			return {
				label: m.admin_attachments_title(),
				href: resolve("/(app)/admin/attachments"),
			};
		case "api-keys":
			return {
				label: m.api_keys_title(),
				href: resolve("/(app)/admin/api-keys"),
			};
		case "webhooks":
			return {
				label: m.webhooks_title(),
				href: resolve("/(app)/admin/webhooks"),
			};
		case "export":
			return {
				label: m.export_title(),
				href: resolve("/(app)/admin/export"),
			};
	}
}

/** The administration pages the user may open, in sidebar order. */
export function adminNav(
	sections: readonly AdminSectionId[],
	pathname: string,
): NavItem[] {
	return markCurrent(sections.map(adminPage), pathname);
}

/**
 * A sidebar: its accessible name and its links. `groups` follow the entries, each with a label of its own.
 */
export type SidebarArea = {
	label: string;
	entries: NavItem[];
	groups?: { label: string; entries: NavItem[] }[];
};

/** The name of a part of the documentation. */
export function docsGroupLabel(id: DocsGroup["id"]): string {
	switch (id) {
		case "user":
			return m.docs_group_user();
		case "plugins":
			return m.docs_group_plugins();
		case "admin":
			return m.docs_group_admin();
		case "developer":
			return m.docs_group_developer();
	}
}

/** The sidebar of the documentation: its overview, then the pages by audience. */
export function docsSidebar(
	groups: readonly DocsGroup[],
	pathname: string,
): SidebarArea {
	const overview = resolve("/(app)/docs");
	return {
		label: m.docs_title(),
		entries: [
			{
				label: m.docs_overview(),
				href: overview,
				current: pathOf(overview, pathname) === pathname,
			},
		],
		groups: groups.map(({ id, pages }) => ({
			label: docsGroupLabel(id),
			entries: pages.map(({ href, title }) => ({
				label: title,
				href,
				current: href === pathname,
			})),
		})),
	};
}

/**
 * The sidebar of the page's area: the administration sections (on `/admin/…`, only those the user may
 * open) and the signed-in user's settings (`/settings` and `/account/…`). No sidebar elsewhere, and
 * none where the user has nothing to choose.
 */
export function sidebarFor(
	pathname: string,
	{
		adminSections,
		signedIn,
	}: { adminSections: readonly AdminSectionId[]; signedIn: boolean },
): SidebarArea | undefined {
	if (pathname.startsWith("/admin/")) {
		const entries = adminNav(adminSections, pathname);
		return entries.length > 0
			? { label: m.shell_administration(), entries }
			: undefined;
	}
	const settings = resolve("/(app)/settings");
	const onSettings = isCurrent(pathOf(settings, pathname), pathname);
	if (signedIn && (onSettings || pathname.startsWith("/account/"))) {
		return {
			label: m.settings_title(),
			entries: markCurrent(
				[
					{ label: m.settings_nav_preferences(), href: settings },
					{
						label: m.sessions_title(),
						href: resolve("/(app)/account/sessions"),
					},
				],
				pathname,
			),
		};
	}
	return undefined;
}
