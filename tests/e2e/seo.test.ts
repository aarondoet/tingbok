import { randomUUID } from "node:crypto";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * Search engines and sharing (§10.9): robots.txt and the sitemap, the fail-closed X-Robots-Tag of every
 * private route, and the admin page for the site name, the share image and the favicon. The public
 * page's head is checked with the public pages (public-pages.test.ts).
 */

test(
	"robots.txt allows the public pages and names the sitemap",
	{ tag: "@smoke" },
	async ({ request }) => {
		const response = await request.get("/robots.txt");
		expect(response.status()).toBe(200);
		expect(response.headers()["content-type"]).toContain("text/plain");
		const text = await response.text();
		expect(text).toContain("Allow: /p/");
		expect(text).not.toMatch(/^Disallow: \/p/m);
		expect(text).toMatch(/^Sitemap: .*\/sitemap\.xml$/m);
	},
);

test("sitemap.xml is a valid sitemap index", async ({ request }) => {
	const response = await request.get("/sitemap.xml");
	expect(response.status()).toBe(200);
	expect(response.headers()["content-type"]).toContain("xml");
	expect(await response.text()).toContain("<sitemapindex");
});

test("every private route sends noindex, nofollow", async ({ request }) => {
	for (const path of [
		"/",
		"/login",
		"/protocols",
		"/admin/seo",
		"/no-such-page",
	]) {
		const response = await request.get(path, { maxRedirects: 0 });
		expect(response.headers()["x-robots-tag"], path).toBe("noindex, nofollow");
	}
});

for (const { locale, browser, title } of [
	{ locale: "en", browser: "en-GB", title: "Search engines and sharing" },
	{ locale: "de", browser: "de-DE", title: "Suchmaschinen und Teilen" },
] as const) {
	test.describe(`the search engines admin page in ${locale}`, () => {
		test.use({ locale: browser });

		for (const theme of ["light", "dark"] as const) {
			test(`has one heading, a title and no violations (${theme})`, async ({
				page,
				expectAccessible,
			}) => {
				const email = `seo-${locale}-${theme}-${randomUUID().slice(0, 8)}@example.org`;
				await upsertMockUser({ name: "Ada Admin", email, groups: ["admin"] });
				await signInAs(page, email);
				await page.emulateMedia({ colorScheme: theme });
				await page.goto("/admin/seo");
				await expect(page).toHaveTitle(`${title} · Tingbok`);
				await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
				await expectAccessible();
			});
		}
	});
}

test(
	"an admin saves the site settings with a plain form post",
	{ tag: "@no-js" },
	async ({ page }) => {
		const email = `seo-save-${randomUUID().slice(0, 8)}@example.org`;
		await upsertMockUser({ name: "Ada Admin", email, groups: ["admin"] });
		await signInAs(page, email);
		await page.goto("/admin/seo");
		await expect(page.getByRole("textbox", { name: /Site name/ })).toHaveValue(
			"Tingbok",
		);
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(page.getByText("The settings were saved.")).toBeVisible();
	},
);

test("a reader without the admin right has no access to the page", async ({
	page,
}) => {
	const email = `seo-reader-${randomUUID().slice(0, 8)}@example.org`;
	await upsertMockUser({ name: "Rita Reader", email, groups: ["readers"] });
	await signInAs(page, email);
	const response = await page.goto("/admin/seo");
	expect(response?.status()).toBe(403);
});
