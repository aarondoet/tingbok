import { randomUUID } from "node:crypto";
import type { Locator } from "@playwright/test";
import { expect, test } from "./test.ts";

/*
 * The in-app documentation as a visitor meets it: without signing in, in the language of the browser, with the
 * guides of the plugins that run, a search that works with and without JavaScript, and help links from the app.
 * The suite enables every built-in plugin except the printer.
 */

const LANGUAGES = [
	{
		locale: "en",
		browser: "en-US",
		title: "Documentation",
		sheet: "Cheat sheet",
		guide: /Todos/,
	},
	{
		locale: "de",
		browser: "de-DE",
		title: "Dokumentation",
		sheet: "Spickzettel",
		guide: /Todos|Aufgaben/,
	},
];

for (const { locale, browser, title, sheet, guide } of LANGUAGES) {
	test.describe(`in ${locale}`, () => {
		test.use({ locale: browser });

		// One test per page: each is checked with axe in both themes.
		const pages: {
			name: string;
			path: string;
			heading: string | RegExp;
			check?: (main: Locator) => Promise<void>;
		}[] = [
			{
				name: "the overview",
				path: "/docs",
				heading: title,
				check: (main) =>
					expect(main.getByRole("link", { name: sheet })).toHaveAttribute(
						"href",
						"/docs/cheat-sheet",
					),
			},
			{
				name: "the cheat sheet with the block types of the plugins that run",
				path: "/docs/cheat-sheet",
				heading: sheet,
				check: (main) =>
					expect(
						main.getByRole("heading", {
							level: 3,
							name: "motion",
							exact: true,
						}),
					).toBeVisible(),
			},
			{
				name: "the list of diagnostics",
				path: "/docs/diagnostics",
				heading: /./,
			},
			{
				name: "a plugin's guide",
				path: "/docs/plugins/builtin/todos",
				heading: guide,
			},
			{
				name: "the search results",
				path: "/docs/search?q=webhook",
				heading: /./,
				check: (main) =>
					expect(
						main.getByRole("link", { name: /^Webhooks/ }).first(),
					).toBeVisible(),
			},
		];
		for (const { name, path, heading, check } of pages) {
			test(
				`${name}: reads without JavaScript and is accessible`,
				{ tag: ["@no-js"] },
				async ({ page, expectAccessible }) => {
					await page.goto(path);
					await expect(page.locator("html")).toHaveAttribute("lang", locale);
					await expect(
						page.getByRole("heading", { level: 1, name: heading }),
					).toBeVisible();
					await check?.(page.getByRole("main"));
					for (const theme of ["light", "dark"] as const) {
						await page.emulateMedia({ colorScheme: theme });
						await expectAccessible();
					}
				},
			);
		}
	});
}

test("the search shows results while typing, and Enter opens the results page", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	await gotoHydrated("/docs");
	const field = page.getByRole("searchbox", {
		name: "Search the documentation",
	});
	await field.fill("multiple instances");
	const main = page.getByRole("main");
	const hit = main.getByRole("link", { name: /multiple instances/i });
	await expect(hit.first()).toBeVisible();
	await expect(main.getByRole("status")).toHaveText(/sections? found/);
	await expectAccessible();
	await field.press("Enter");
	await expect(page).toHaveURL(/\/docs\/search\?q=multiple\+instances$/);
	await hit.first().click();
	await expect(page).toHaveURL(/\/docs\/multiple-instances/);
});

test("the sidebar leads through the pages and marks the open one", async ({
	page,
	gotoHydrated,
}) => {
	await gotoHydrated("/docs");
	const sidebar = page.getByRole("complementary", { name: "Documentation" });
	await sidebar.getByRole("link", { name: "Webhooks" }).click();
	await expect(
		page.getByRole("heading", { level: 1, name: "Webhooks" }),
	).toBeVisible();
	await expect(sidebar.getByRole("link", { name: "Webhooks" })).toHaveAttribute(
		"aria-current",
		"page",
	);
});

test("a page that does not exist and the guide of a disabled plugin are not found", async ({
	page,
}) => {
	for (const path of [
		"/docs/no-such-page",
		"/docs/plugins/builtin/printer",
		"/docs/plugins/acme/none",
	]) {
		expect((await page.goto(path))?.status(), path).toBe(404);
	}
});

test("the documentation is not indexed by search engines", async ({
	page,
	request,
}) => {
	const response = await page.goto("/docs/getting-started");
	const robots =
		response?.headers()["x-robots-tag"] ??
		(await page
			.locator('meta[name="robots"]')
			.getAttribute("content", { timeout: 2000 }));
	expect(robots).toContain("noindex");
	expect((await request.get("/docs/index.json?locale=de")).status()).toBe(200);
});

test("the footer and a page's help link lead to the documentation", async ({
	page,
	loginAs,
	gotoHydrated,
}) => {
	await loginAs({
		name: "Dora Docs",
		email: `dora-docs-${randomUUID().slice(0, 8)}@example.org`,
		groups: ["admin"],
	});
	await gotoHydrated("/admin/webhooks");
	await page.getByRole("link", { name: "Help: Webhooks" }).click();
	await expect(page).toHaveURL(/\/docs\/webhooks$/);
	await page
		.getByRole("contentinfo")
		.getByRole("link", { name: "Documentation" })
		.click();
	await expect(page).toHaveURL(/\/docs$/);
});
