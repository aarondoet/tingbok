import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import { afterEach, expect, it, vi } from "vitest";
import { msg, setContextProvider } from "#lib/i18n/runtime.ts";
import Layout from "./+layout.svelte";

vi.mock("#lib/components/LanguagePicker.svelte", async () => ({
	default: (await import("../../tests/fixtures/Empty.svelte")).default,
}));

afterEach(() => setContextProvider(() => undefined));

it("leaves the server's request-based locale provider in place", () => {
	const provider = () => ({ locale: "de", sources: [0], epoch: 0 });
	setContextProvider(provider);
	const children = createRawSnippet(() => ({ render: () => "<main></main>" }));
	const { body } = render(Layout, {
		props: {
			data: {
				i18n: { locale: "en", sources: [0], epoch: 0 },
				timeZone: "UTC",
				languages: [],
			},
			children,
		} as never,
	});
	expect(body).toContain("<main></main>");
	expect(body).toContain("<footer>");
	const hello = msg("hello", [
		[0, "en", "Hello"],
		[0, "de", "Hallo"],
	]);
	expect(hello()).toBe("Hallo");
});
