/** Server rendering of the app layout: the frame and the page's title are in the response. */
import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import { expect, it, vi } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Layout from "./+layout.svelte";

vi.mock("$app/state", () => ({
	page: { data: { title: () => "Home" }, url: new URL("http://localhost/") },
}));
// The remote form outside a request: a stand-in with the same shape.
vi.mock("#lib/remote/locale.remote.ts", () => ({
	setLocale: {
		method: "POST",
		action: "?/remote=locale",
		fields: { locale: { as: () => ({ name: "locale" }), issues: () => [] } },
	},
}));

useLocale("en");

it("renders the page in the frame, titled", () => {
	const { head, body } = render(Layout, {
		props: {
			data: {
				i18n: { locale: "en", sources: [0], epoch: 0 },
				timeZone: "UTC",
				languages: [{ locale: "en", label: "English 100 %" }],
				version: "1.2.3",
				user: null,
			},
			children: createRawSnippet(() => ({ render: () => "<h1>Home</h1>" })),
		} as never,
	});
	expect(head).toContain("<title>Home · Tingbok</title>");
	const html = body.replaceAll(/<!--.*?-->/g, "");
	expect(html).toMatch(
		/<main id="main"[^>]*><div [^>]*><h1>Home<\/h1><\/div><\/main>/,
	);
	expect(html).toContain("Tingbok 1.2.3");
});
