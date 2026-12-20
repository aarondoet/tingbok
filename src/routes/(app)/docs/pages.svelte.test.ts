/** The pages of the documentation: the overview, a page of core, a page of a plugin and the search results. */
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { createDocsLibrary } from "#lib/docs/library.ts";
import Overview from "./+page.svelte";
import CorePage from "./[page]/+page.svelte";
import PluginPage from "./plugins/[ns]/[name]/[[page]]/+page.svelte";
import SearchPage from "./search/+page.svelte";

const library = createDocsLibrary({
	files: [
		{
			locale: "en",
			page: "start",
			text: "---\ntitle: Start\norder: 1\naudience: user\n---\n# Start\n\nHello",
		},
		{
			plugin: "acme:budget",
			locale: "en",
			page: "budget",
			text: "---\ntitle: Budget\norder: 1\naudience: user\n---\n# Budget\n\nMoney",
		},
	],
});
const i18n = { locale: "en", sources: [0], epoch: 0 };

describe("the documentation in English", () => {
	useLocale("en");

	it("has an overview with the search and every page by part", async () => {
		const screen = await render(Overview, {
			data: { i18n, docs: library.groups("en") },
		} as never);
		await expect
			.element(screen.getByRole("heading", { level: 1 }))
			.toHaveTextContent("Documentation");
		await expect.element(screen.getByRole("searchbox")).toBeVisible();
		await expect
			.element(
				screen
					.getByRole("region", { name: "Using Tingbok" })
					.getByRole("link", { name: "Start" }),
			)
			.toHaveAttribute("href", "/docs/start");
		await expect
			.element(
				screen
					.getByRole("region", { name: "Plugins" })
					.getByRole("link", { name: "Budget" }),
			)
			.toHaveAttribute("href", "/docs/plugins/acme/budget");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it.each([
		["core", CorePage, "/docs/start", "Start", "Hello"],
		["a plugin", PluginPage, "/docs/plugins/acme/budget", "Budget", "Money"],
	] as const)("shows a page of %s", async (_of, Page, href, title, text) => {
		const screen = await render(
			Page as typeof CorePage,
			{
				data: { i18n, doc: library.page(href, "en") },
			} as never,
		);
		await expect
			.element(screen.getByRole("heading", { level: 1 }))
			.toHaveTextContent(title);
		await expect.element(screen.getByText(text)).toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it.each([
		["overview", Overview, { docs: [] }],
		["results page", SearchPage, { query: "", hits: [] }],
	])("searches in the reader's language on the %s", async (_of, Page, data) => {
		const fetched = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async () => Response.json([]));
		const screen = await render(
			Page as typeof Overview,
			{ data: { i18n: { ...i18n, locale: "de" }, ...data } } as never,
		);
		await screen.getByRole("searchbox").click();
		await vi.waitFor(() =>
			expect(fetched).toHaveBeenCalledWith("/docs/index.json?locale=de"),
		);
		fetched.mockRestore();
	});

	it("lists the results of a search, and nothing without a query", async () => {
		const screen = await render(SearchPage, {
			data: {
				i18n,
				query: "hello",
				hits: [{ href: "/docs/start", page: "Start", excerpt: "Hello" }],
			},
		} as never);
		await expect.element(screen.getByRole("searchbox")).toHaveValue("hello");
		await expect.element(screen.getByText("1 section found.")).toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Start" }))
			.toHaveAttribute("href", "/docs/start");
		await expectNoAxeViolationsInBothThemes(screen.container);

		await screen.rerender({ data: { i18n, query: "", hits: [] } } as never);
		await expect.element(screen.getByRole("searchbox")).toHaveValue("");
		expect(screen.getByText("Nothing found.").elements()).toHaveLength(0);
	});
});
