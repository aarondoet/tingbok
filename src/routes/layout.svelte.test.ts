import { createRawSnippet } from "svelte";
import { afterEach, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { msg, setContextProvider } from "#lib/i18n/runtime.ts";
import Layout from "./+layout.svelte";

afterEach(() => {
	setContextProvider(() => undefined);
	document.documentElement.lang = "en";
	document.documentElement.dir = "ltr";
	delete document.documentElement.dataset.hydrated;
});

const data = (locale: string) => ({
	i18n: { locale, sources: [0], epoch: 0 },
	timeZone: "Europe/Berlin",
	languages: [{ locale, label: locale }],
	version: "1.0.0",
	plugins: [],
});
const children = createRawSnippet(() => ({ render: () => "<main></main>" }));

it("gives messages the page's locale and zone and sets lang and dir", async () => {
	const screen = await render(Layout, { data: data("ar"), children } as never);
	const hello = msg("hello", [
		[0, "en", "Hello"],
		[0, "ar", "مرحبا"],
	]);
	expect(hello()).toBe("مرحبا");
	expect(document.documentElement.lang).toBe("ar");
	expect(document.documentElement.dir).toBe("rtl");
	await expect.element(screen.getByRole("main")).toBeInTheDocument();
});

it("marks the page as hydrated once it is mounted", async () => {
	expect(document.documentElement.dataset.hydrated).toBeUndefined();
	await render(Layout, { data: data("en"), children } as never);
	expect(document.documentElement.dataset.hydrated).toBe("");
});

it("sets a left-to-right direction for other locales", async () => {
	document.documentElement.dir = "rtl";
	await render(Layout, { data: data("de"), children } as never);
	expect(document.documentElement.lang).toBe("de");
	expect(document.documentElement.dir).toBe("ltr");
});
