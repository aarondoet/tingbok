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
			version: "1.2.3",
			languages: [{ locale: "en", label: "English 100 %" }],
			locale: "en",
			children: createRawSnippet(() => ({ render: () => "<h1>Home</h1>" })),
		},
	});
	expect(head).toContain("<title>Home · Tingbok</title>");
	const html = body.replaceAll(/<!--.*?-->/g, "");
	expect(html).toMatch(
		/<header [^>]*><div [^>]*><a href="\/" class="[^"]*">\s*Tingbok\s*<\/a><\/div>\s*<nav aria-label="Main"[^>]*>[\s\S]*<a href="\/" aria-current="page"[^>]*>\s*Home\s*<\/a>[\s\S]*<main id="main"[^>]*><h1>Home<\/h1><\/main>[\s\S]*<footer [^>]*>[\s\S]*<span>Tingbok 1\.2\.3<\/span>[\s\S]*<form method="POST" action="\?\/remote=locale">[\s\S]*<\/footer>/,
	);
});
