/** Server rendering of the frame: the title, the links and the footer need no JavaScript. */
import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import { expect, it, vi } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Provide from "../../../tests/helpers/plugin-client/Provide.svelte";
import { runtimeWithSlots } from "../../../tests/helpers/plugin-client/slots.ts";
import UserEntry from "../../../tests/helpers/plugin-client/UserEntry.svelte";
import AppFrame from "./AppFrame.svelte";

// The remote form outside a request: a stand-in with the same shape.
vi.mock("#lib/remote/locale.remote.ts", () => ({
	setLocale: {
		method: "POST",
		action: "?/remote=locale",
		fields: { locale: { as: () => ({ name: "locale" }), issues: () => [] } },
	},
}));

useLocale("en");

it("renders the title, the brand, the navigation and the footer", () => {
	const { head, body } = render(AppFrame, {
		props: {
			title: "Home",
			pathname: "/",
			user: null,
			version: "1.2.3",
			languages: [{ locale: "en", label: "English 100 %" }],
			locale: "en",
			children: createRawSnippet(() => ({ render: () => "<h1>Home</h1>" })),
		},
	});
	expect(head).toContain("<title>Home · Tingbok</title>");
	const html = body.replaceAll(/<!--.*?-->/g, "");
	expect(html).toMatch(
		/<header [^>]*><div [^>]*><a href="\/" class="[^"]*">\s*Tingbok\s*<\/a><\/div>\s*<nav aria-label="Main"[^>]*>[\s\S]*<a href="\/" aria-current="page"[^>]*>\s*Home\s*<\/a>[\s\S]*<main id="main"[^>]*><div [^>]*><h1>Home<\/h1><\/div><\/main>[\s\S]*<footer [^>]*>[\s\S]*<span>Tingbok 1\.2\.3<\/span>[\s\S]*<form method="POST" action="\?\/remote=locale"[^>]*>[\s\S]*<\/footer>/,
	);
});

const frame = (extra: Record<string, unknown>) =>
	render(AppFrame, {
		props: {
			pathname: "/",
			user: null,
			version: "1.2.3",
			languages: [{ locale: "en", label: "English 100 %" }],
			locale: "en",
			children: createRawSnippet(() => ({ render: () => "<h1>x</h1>" })),
			...extra,
		},
	}).body.replaceAll(/<!--.*?-->/g, "");

it("links to the sign-in page, returning to the current page, when nobody is signed in", () => {
	expect(frame({})).toMatch(/<a href="\/login" class="[^"]*">Sign in<\/a>/);
	expect(frame({ pathname: "/protocols", search: "?page=2" })).toContain(
		'href="/login?redirect=%2Fprotocols%3Fpage%3D2"',
	);
	expect(frame({ pathname: "/login" })).not.toContain("Sign in</a>");
});

it("shows who is signed in, a link to their sessions and a sign-out form post", () => {
	const html = frame({ user: { name: "Ida Integration" } });
	expect(html).toContain("Signed in as Ida Integration");
	expect(html).toMatch(/<a href="\/settings"[^>]*>\s*Settings\s*<\/a>/);
	// The sessions are reached from the settings sidebar, not from the user menu.
	expect(html).not.toContain('href="/account/sessions"');
	// The user menu of the wide header, and the links of the small-screen menu, both post the sign-out form.
	expect(html).toMatch(
		/<button [^>]*aria-haspopup="menu"[^>]*>\s*Ida Integration/,
	);
	expect(html).toMatch(
		/<form method="post" action="\/auth\/sign-out" class="contents">[\s\S]*?<button[^>]*>Sign out<\/button><\/form>/,
	);
	expect(html).not.toContain("Sign in</a>");
});

it("offers the first administration section in both user menus to an administrator", () => {
	const html = frame({
		user: { name: "Ada Admin" },
		adminSections: ["audit", "plugins"],
	});
	// The header's menu item and the small-screen menu's link, both to the first section.
	expect(html.match(/href="\/admin\/audit"/g)).toHaveLength(2);
	expect(html).not.toContain('href="/admin/plugins"');
	expect(html.match(/>\s*Administration\s*</g)).toHaveLength(2);
});

it("renders the navigation icons and the user menu entries of plugins without JavaScript", () => {
	const html = render(Provide, {
		props: {
			runtime: runtimeWithSlots({ "nav.user": UserEntry }),
			target: AppFrame,
			props: {
				pathname: "/",
				user: { name: "Ida Integration" },
				version: "1.2.3",
				languages: [{ locale: "en", label: "English 100 %" }],
				locale: "en",
				pluginNav: [{ label: "Todos", href: "/x/builtin/todos", icon: "star" }],
				children: createRawSnippet(() => ({ render: () => "<h1>x</h1>" })),
			},
		},
	}).body.replaceAll(/<!--.*?-->/g, "");
	expect(html).toMatch(
		/<a href="\/x\/builtin\/todos"[^>]*><svg aria-hidden="true"[\s\S]*?<\/svg>\s*Todos<\/a>/,
	);
	expect(html).toMatch(
		/<a href="\/plugins\/acme\/tokens"[^>]*>API tokens<\/a>/,
	);
});
