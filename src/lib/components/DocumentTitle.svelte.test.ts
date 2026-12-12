import { hydrate } from "svelte";
import { render as renderOnServer } from "svelte/server";
import { expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { SITE_NAME } from "#lib/site.ts";
import DocumentTitle from "./DocumentTitle.svelte";

it("titles the document with the page's title, and follows a change of it", async () => {
	const screen = await render(DocumentTitle, {
		data: { title: () => "First" },
	});
	expect(document.title).toBe(`First · ${SITE_NAME}`);
	await screen.rerender({ data: { title: () => "Second" } });
	expect(document.title).toBe(`Second · ${SITE_NAME}`);
	await screen.rerender({ data: {} });
	expect(document.title).toBe(SITE_NAME);
	screen.unmount();
});

it("hydrates the markup the server rendered", () => {
	const server = renderOnServer(DocumentTitle, {
		props: { data: { title: () => "Served" } },
	});
	const target = document.createElement("div");
	target.innerHTML = server.body;
	document.body.append(target);
	expect(() =>
		hydrate(DocumentTitle, {
			target,
			props: { data: { title: () => "Served" } },
		}),
	).not.toThrow();
	target.remove();
});

it("leaves the title to the SEO head when the page carries one", async () => {
	document.title = "before";
	const screen = await render(DocumentTitle, {
		data: { title: () => "Own", seo: { title: "From the head" } },
	});
	expect(document.title).toBe("before");
	screen.unmount();
});
