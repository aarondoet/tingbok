import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expectNoAxeViolations } from "../helpers/axe-e2e.ts";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";
import { addAuthor } from "./author.ts";

/*
 * Public pages: a published protocol of a type with anonymous read is shown to a visitor who is not
 * signed in (public version only, server-rendered, with its stored PDF), and a type without it, or a
 * protocol that is not published, is a 404.
 */

const DATE = "2026-12-24";

/** Publishes a protocol of a new type, with or without anonymous read; returns its type and slug. */
async function publish(page: Page, anonymousRead: boolean) {
	const suffix = randomUUID().slice(0, 8);
	const email = `public-${suffix}@example.org`;
	await upsertMockUser({ name: `Paula ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);
	const shortName = `q${suffix}`;
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Council ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(shortName);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const id = new URL(page.url()).pathname.split("/").pop() ?? "";
	if (anonymousRead) {
		await page
			.getByRole("checkbox", { name: "Read without signing in" })
			.check();
		await page.getByRole("button", { name: "Save settings" }).click();
		await expect(page.getByText("The settings are saved.")).toBeVisible();
	}
	await page.goto("/protocols/new");
	await page.getByRole("combobox", { name: "Meeting type" }).selectOption(id);
	await page.getByRole("textbox", { name: "Date" }).fill(DATE);
	await page.getByRole("button", { name: "Create protocol" }).click();
	const slug = `${shortName}-${DATE}`;
	await expect(page).toHaveURL(new RegExp(`/protocols/${slug}$`));
	await page.getByRole("button", { name: "Start meeting" }).click();
	await addAuthor(page);
	await page.getByRole("button", { name: "Compile draft" }).click();
	await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
	return { shortName, slug };
}

async function publishIt(page: Page) {
	// The dialog is client-side: click only once the page has hydrated after the compile.
	await expect(page.locator("html")).toHaveAttribute("data-hydrated", "");
	await page.getByRole("button", { name: "Publish…" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Publish protocol" })
		.click();
	await expect(
		page.getByText("This protocol is published and cannot be edited."),
	).toBeVisible();
}

test("a visitor reads a published protocol of an open type and downloads its PDF", async ({
	page,
	browser,
	baseURL,
}) => {
	const { shortName, slug } = await publish(page, true);
	const path = `/p/${shortName}/${slug}`;
	// Nothing is public before publishing.
	const visitor = await browser.newContext({ baseURL });
	const anonymous = visitor.request;
	expect((await anonymous.get(path)).status()).toBe(404);

	await publishIt(page);

	const response = await anonymous.get(path);
	expect(response.status()).toBe(200);
	const html = await response.text();
	expect(html).toContain(`Council`);
	expect(html).toContain("Download PDF");
	expect(html).not.toContain("internal");
	expect(response.headers()["cache-control"]).toBe("public, max-age=60");
	// The page is server-rendered: no editor, no room.
	expect(html).not.toContain("/collab");

	const pdf = await anonymous.get(`${path}/export.pdf?version=internal`);
	expect(pdf.status()).toBe(200);
	expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
	expect(pdf.headers()["cache-control"]).toBe("public, max-age=300");

	const visitorPage = await visitor.newPage();
	await visitorPage.goto(path);
	await expect(visitorPage.getByRole("heading", { level: 1 })).toContainText(
		"Council",
	);
	await expect(
		visitorPage.getByRole("link", { name: "Download PDF" }),
	).toBeVisible();
	await expectNoAxeViolations(visitorPage);
	await visitor.close();
});

test("a type without anonymous read has no public page", async ({
	page,
	browser,
	baseURL,
}) => {
	const { shortName, slug } = await publish(page, false);
	await publishIt(page);
	const visitor = await browser.newContext({ baseURL });
	const path = `/p/${shortName}/${slug}`;
	expect((await visitor.request.get(path)).status()).toBe(404);
	expect((await visitor.request.get(`${path}/export.pdf`)).status()).toBe(404);
	await visitor.close();
});

test("a public page carries its search engine head in the served HTML, and indexing follows the protocol's choice", async ({
	page,
	browser,
	baseURL,
}) => {
	const { shortName, slug } = await publish(page, true);
	await publishIt(page);
	const path = `/p/${shortName}/${slug}`;
	const visitor = await browser.newContext({ baseURL });
	const response = await visitor.request.get(path);
	expect(response.headers()["x-robots-tag"]).toBe("index, follow");
	const html = await response.text();
	expect(html).toContain(`<link rel="canonical" href="${baseURL}${path}"`);
	expect(html).toContain('<meta name="robots" content="index, follow"');
	expect(html).toContain('property="og:title"');
	const graph =
		/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
	expect(
		JSON.parse(graph![1]!)["@graph"].map(
			(n: { "@type": string }) => n["@type"],
		),
	).toEqual(
		expect.arrayContaining(["Organization", "WebSite", "BreadcrumbList"]),
	);
	// The sitemap lists the page.
	const sitemap = await visitor.request.get("/sitemaps/protocols-1.xml");
	expect(await sitemap.text()).toContain(path);

	// The editor hides it from search engines under "Search engines" on the protocol page.
	await page.goto(`/protocols/${slug}`);
	await page.getByRole("radio", { name: "Hide from search engines" }).check();
	await page.getByRole("button", { name: "Save", exact: true }).first().click();
	await expect(
		page.getByText("The search engine setting was saved."),
	).toBeVisible();
	const hidden = await visitor.request.get(path);
	expect(hidden.headers()["x-robots-tag"]).toBe("noindex, nofollow");
	expect(await hidden.text()).toContain(
		'<meta name="robots" content="noindex, nofollow"',
	);
	expect(
		await (await visitor.request.get("/sitemaps/protocols-1.xml")).text(),
	).not.toContain(path);
	await visitor.close();
});
