import { render } from "svelte/server";
import { afterEach, expect, it } from "vitest";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import ThemeToggle from "./ThemeToggle.svelte";

afterEach(() => setContextProvider(() => undefined));

it("is hidden in the server's output: without JavaScript the page follows the system", () => {
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 }));
	expect(render(ThemeToggle).body).toMatch(/^(<!--.*?-->)*<button [^>]*hidden/);
});
