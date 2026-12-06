/** Server rendering of the frame: the title, the links and the footer need no JavaScript. */
import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import { expect, it, vi } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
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
		/<header [^>]*><div [^>]*><a href="\/" class="[^"]*">\s*Tingbok\s*<\/a><\/div>\s*<nav aria-label="Main"[^>]*>[\s\S]*<a href="\/" aria-current="page"[^>]*>\s*Home\s*<\/a>[\s\S]*<main id="main"[^>]*><div [^>]*><h1>Home<\/h1><\/div><\/main>[\s\S]*<footer [^>]*>[\s\S]*<span>Tingbok 1\.2\.3<\/span>[\s\S]*<form method="POST" action="\?\/remote=locale">[\s\S]*<\/footer>/,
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
	expect(html).toMatch(
		/<a href="\/account\/sessions"[^>]*>\s*Sessions\s*<\/a>/,
	);
	expect(html).toMatch(
		/<form method="post" action="\/auth\/sign-out"><button[^>]*>Sign out<\/button><\/form>/,
	);
	expect(html).not.toContain("Sign in</a>");
});
