import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import { afterEach, expect, it, vi } from "vitest";
import { msg, setContextProvider } from "#lib/i18n/runtime.ts";
import Layout from "./+layout.svelte";

vi.mock("$app/state", () => ({ page: { data: {} } }));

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
				version: "1.0.0",
				plugins: [],
			},
			children,
		} as never,
	});
	expect(body).toContain("<main></main>");
	expect(body).not.toContain("<footer");
	const hello = msg("hello", [
		[0, "en", "Hello"],
		[0, "de", "Hallo"],
	]);
	expect(hello()).toBe("Hallo");
});
