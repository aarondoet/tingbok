/** Server rendering of the error page: it works without JavaScript. */
import { render } from "svelte/server";
import { expect, it, vi } from "vitest";
import { useLocale } from "../../tests/helpers/i18n.ts";
import ErrorPage from "./+error.svelte";

vi.mock("$app/state", () => ({
	page: {
		status: 403,
		url: new URL("http://localhost/secret"),
		data: {
			i18n: { locale: "en", sources: [0], epoch: 0 },
			timeZone: "UTC",
			languages: [{ locale: "en", label: "English 100 %" }],
			version: "1.2.3",
			user: null,
		},
	},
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

it("renders the error in the frame with a link home", () => {
	const { head, body } = render(ErrorPage);
	expect(head).toContain("<title>No access · Tingbok</title>");
	const html = body.replaceAll(/<!--.*?-->/g, "");
	expect(html).toMatch(
		/<main id="main"[^>]*>[\s\S]*Error 403[\s\S]*<h1 [^>]*>No access<\/h1>[\s\S]*<a href="\/"[^>]*>Go to the home page<\/a>[\s\S]*<\/main>/,
	);
});
