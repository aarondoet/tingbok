import { createRawSnippet } from "svelte";
import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Layout from "./+layout.svelte";

const state = vi.hoisted(() => ({
	page: {
		data: {} as { title?: () => string },
		url: new URL("http://localhost/"),
	},
}));
vi.mock("$app/state", () => state);

useLocale("en");

const renderLayout = () =>
	render(Layout, {
		data: {
			i18n: { locale: "en", sources: [0], epoch: 0 },
			timeZone: "UTC",
			languages: [{ locale: "en", label: "English 100 %" }],
			version: "1.2.3",
			user: null,
		},
		children: createRawSnippet(() => ({ render: () => "<h1>Home</h1>" })),
	} as never);

it("frames the page with the version and languages from the layout data", async () => {
	await page.viewport(1024, 768);
	const screen = await renderLayout();
	await expect.element(screen.getByText("Tingbok 1.2.3")).toBeVisible();
	await expect.element(screen.getByLabelText("Language")).toHaveValue("en");
	await expect
		.element(screen.getByRole("link", { name: "Home" }))
		.toHaveAttribute("aria-current", "page");
	await expect.element(screen.getByRole("main")).toHaveTextContent("Home");
	expect(document.title).toBe("Tingbok");
});

it("titles the document with the page's title", async () => {
	state.page.data = { title: () => "Home" };
	await renderLayout();
	expect(document.title).toBe("Home · Tingbok");
});
