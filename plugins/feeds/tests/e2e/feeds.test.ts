import type { APIRequestContext, Page } from "@playwright/test";
import {
	ALL_INTERNAL_MARKERS,
	PUBLIC_MARKER,
} from "../../../../tests/confidentiality/fixtures.ts";
import { signInAdmin } from "../../../../tests/e2e/draft.ts";
import { expect, test } from "../../../../tests/e2e/test.ts";
import { readAtom, readRss } from "../../../../tests/helpers/feed-validity.ts";
import {
	type Published,
	SEED_BODY,
	SEED_TITLE,
} from "../../../../tests/helpers/publish-seed.ts";

/*
 * A visitor finds the feeds from the pages of the site, and a feed follows what is published and what search
 * engines may list. The protocol is published through the app's own flow, with internal parts in its text.
 */

test.beforeEach(async ({ page }) => {
	const enabled = await page.request.get(
		"/test/plugin-pages?active=builtin:motions,tingbok:feeds",
	);
	expect(enabled.status(), await enabled.text()).toBe(200);
});

async function publish(request: APIRequestContext): Promise<Published> {
	const response = await request.post("/test/confidential", {
		data: SEED_BODY,
	});
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as Published;
}

/** The feeds a page names in its head: what a feed reader looks for. The host is that of `PUBLIC_URL`. */
const feedsOf = (page: Page) =>
	page
		.locator('head link[rel="alternate"][type$="+xml"]')
		.evaluateAll((links) =>
			links.map((link) => ({
				type: link.getAttribute("type"),
				title: link.getAttribute("title"),
				path: new URL((link as HTMLLinkElement).href).pathname,
			})),
		);

const read = async (request: APIRequestContext, path: string) => {
	const response = await request.get(path);
	expect(response.status()).toBe(200);
	return response.text();
};

test("a visitor finds the feeds from the public page, the start page and the sign-in page", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	const { protocolId, publicPath } = await publish(page.request);

	await gotoHydrated(publicPath);
	const feeds = await feedsOf(page);
	expect(feeds.map((feed) => feed.type)).toEqual([
		"application/atom+xml",
		"application/rss+xml",
		"application/atom+xml",
		"application/rss+xml",
	]);
	await expectAccessible();
	for (const { path, type } of feeds) {
		// The feed can be behind for the moment the event of the publish needs.
		await expect(async () => {
			const text = await read(page.request, path);
			const { entries } = type!.includes("atom")
				? readAtom(text)
				: readRss(text);
			const entry = entries.find(({ id }) => id === `urn:uuid:${protocolId}`)!;
			expect(entry.title).toBe(SEED_TITLE);
			expect(new URL(entry.url).pathname).toBe(publicPath);
			// The titles of the agenda, an internal item under its public title; never text of the protocol.
			expect(entry.html).toContain("<li>Personnel matter</li>");
			for (const hidden of [...ALL_INTERNAL_MARKERS, PUBLIC_MARKER, "Salary"])
				expect(text).not.toContain(hidden);
		}).toPass({ timeout: 15_000 });
	}

	for (const path of ["/", "/login"]) {
		await gotoHydrated(path);
		expect(await feedsOf(page)).toEqual(feeds.slice(0, 2));
	}
});

test("a protocol leaves the feeds when it is hidden from search engines, and when it is unpublished", async ({
	page,
	gotoHydrated,
}) => {
	const { protocolId, slug } = await publish(page.request);
	const listed = async () =>
		readAtom(
			await read(page.request, "/api/v1/plugins/tingbok/feeds/atom.xml"),
		).entries.some(({ id }) => id === `urn:uuid:${protocolId}`);
	const becomes = (expected: boolean) =>
		expect.poll(listed, { timeout: 15_000 }).toBe(expected);
	await becomes(true);

	await signInAdmin(page, "Fiona Feeds");
	const choose = async (choice: string) => {
		await gotoHydrated(`/protocols/${slug}`);
		await page.getByRole("radio", { name: choice }).check();
		await page
			.getByRole("button", { name: "Save", exact: true })
			.first()
			.click();
		await expect(
			page.getByText("The search engine setting was saved."),
		).toBeVisible();
	};
	await choose("Hide from search engines");
	await becomes(false);
	await choose("Like the meeting type");
	await becomes(true);

	await gotoHydrated(`/protocols/${slug}`);
	await page.getByRole("button", { name: "Unpublish" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Unpublish protocol" })
		.click();
	await becomes(false);
});
