import { expect, it } from "vitest";
import { ADMIN_SECTIONS, type AdminSectionId } from "#lib/admin-sections.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import {
	adminNav,
	docsGroupLabel,
	docsSidebar,
	isCurrent,
	mainNav,
	moreNav,
	sidebarFor,
} from "./nav.ts";

useLocale("en");

const DOCS_GROUPS = [
	"Using Tingbok",
	"Plugins",
	"Administration",
	"Development",
];
const ALL = ADMIN_SECTIONS.map((section) => section.id) as AdminSectionId[];

it("marks the start page as current only on itself", () => {
	expect(mainNav("/")).toEqual([{ label: "Home", href: "/", current: true }]);
	expect(mainNav("/elsewhere")[0]!.current).toBe(false);
});

it("marks a section as current on its own pages and below", () => {
	expect(isCurrent("/protocols", "/protocols")).toBe(true);
	expect(isCurrent("/protocols", "/protocols/42")).toBe(true);
	expect(isCurrent("/protocols", "/protocols-archive")).toBe(false);
	expect(isCurrent("/", "/protocols")).toBe(false);
});

it("lists the protocols only for signed-in users", () => {
	expect(mainNav("/").map((item) => item.label)).toEqual(["Home"]);
	expect(mainNav("/protocols/7", { signedIn: true })).toEqual([
		{ label: "Home", href: "/", current: false },
		{ label: "Protocols", href: "/protocols", current: true },
	]);
});

it("appends the navigation entries of plugins after the core entries", () => {
	expect(
		mainNav("/x/builtin/todos", {
			pluginItems: [{ label: "Todos", href: "/x/builtin/todos" }],
		}),
	).toEqual([
		{ label: "Home", href: "/", current: false },
		{ label: "Todos", href: "/x/builtin/todos", current: true },
	]);
});

it("keeps the meeting types in the More menu, for signed-in users only", () => {
	expect(moreNav("/", false)).toEqual([]);
	expect(moreNav("/meeting-types/new", true)).toEqual([
		{ label: "Meeting types", href: "/meeting-types", current: true },
	]);
});

it("opens the administration pages in sidebar order, each with its title", () => {
	expect(adminNav(ALL, "/admin/audit")).toEqual([
		{ label: "Plugins", href: "/admin/plugins", current: false },
		{ label: "Permissions", href: "/admin/permissions", current: false },
		{ label: "Audit log", href: "/admin/audit", current: true },
		{ label: "Search engines and sharing", href: "/admin/seo", current: false },
		{ label: "PDF templates", href: "/admin/templates", current: false },
		{ label: "Attachments", href: "/admin/attachments", current: false },
		{ label: "API keys", href: "/admin/api-keys", current: false },
		{ label: "Webhooks", href: "/admin/webhooks", current: false },
		{ label: "Data export", href: "/admin/export", current: false },
	]);
});

it("lists only the administration pages the user may open", () => {
	expect(adminNav(["seo"], "/")).toEqual([
		{
			label: "Search engines and sharing",
			href: "/admin/seo",
			current: false,
		},
	]);
	expect(adminNav([], "/")).toEqual([]);
});

it("gives every administration section a page", () => {
	for (const id of ALL) {
		expect(adminNav([id], "/")[0]!.href).toMatch(/^\/admin\//);
	}
});

it("shows the administration sidebar on admin pages, with the sections the user may open", () => {
	expect(
		sidebarFor("/admin/templates/7", {
			adminSections: ["templates"],
			signedIn: true,
		}),
	).toEqual({
		label: "Administration",
		entries: [
			{ label: "PDF templates", href: "/admin/templates", current: true },
		],
	});
});

it("shows no administration sidebar when the user may open no section", () => {
	expect(
		sidebarFor("/admin/plugins", { adminSections: [], signedIn: true }),
	).toBeUndefined();
});

it("shows the settings sidebar on the settings and session pages of a signed-in user", () => {
	const settings = {
		label: "Settings",
		entries: [
			{ label: "Preferences", href: "/settings", current: true },
			{ label: "Sessions", href: "/account/sessions", current: false },
		],
	};
	expect(
		sidebarFor("/settings", { adminSections: [], signedIn: true }),
	).toEqual(settings);
	expect(
		sidebarFor("/account/sessions", { adminSections: [], signedIn: true }),
	).toEqual({
		...settings,
		entries: [
			{ label: "Preferences", href: "/settings", current: false },
			{ label: "Sessions", href: "/account/sessions", current: true },
		],
	});
});

it("shows no settings sidebar to a visitor, nor on other pages", () => {
	expect(
		sidebarFor("/settings", { adminSections: [], signedIn: false }),
	).toBeUndefined();
	expect(
		sidebarFor("/protocols", { adminSections: ALL, signedIn: true }),
	).toBeUndefined();
});

it("marks the current page when a link is relative to the page, as the server renders it", () => {
	expect(mainNav("/settings", { signedIn: true })[0]).toEqual({
		label: "Home",
		href: "/",
		current: false,
	});
	expect(
		adminNav(["audit"], "/admin/audit/1").map((item) => item.current),
	).toEqual([true]);
});

it("names the parts of the documentation", () => {
	expect(
		(["user", "plugins", "admin", "developer"] as const).map(docsGroupLabel),
	).toEqual(DOCS_GROUPS);
});

it("lists the documentation by part and marks the page that is open", () => {
	const groups = [
		{
			id: "admin" as const,
			pages: [
				{
					href: "/docs/webhooks",
					title: "Webhooks",
					audience: "admin" as const,
				},
				{
					href: "/docs/api-keys",
					title: "API keys",
					audience: "admin" as const,
				},
			],
		},
	];
	expect(docsSidebar(groups, "/docs/webhooks")).toEqual({
		label: "Documentation",
		entries: [{ label: "Overview", href: "/docs", current: false }],
		groups: [
			{
				label: DOCS_GROUPS[2],
				entries: [
					{ label: "Webhooks", href: "/docs/webhooks", current: true },
					{ label: "API keys", href: "/docs/api-keys", current: false },
				],
			},
		],
	});
	expect(docsSidebar([], "/docs").entries[0]!.current).toBe(true);
});
