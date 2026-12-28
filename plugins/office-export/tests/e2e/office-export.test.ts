import type { Page } from "@playwright/test";
import {
	ALL_INTERNAL_MARKERS,
	INTERNAL_MARKERS,
	PUBLIC_MARKER,
} from "../../../../tests/confidentiality/fixtures.ts";
import { signInAdmin } from "../../../../tests/e2e/draft.ts";
import { expect, test } from "../../../../tests/e2e/test.ts";
import { readOffice } from "../../../../tests/helpers/office.ts";
import {
	type Published,
	SEED_BODY,
} from "../../../../tests/helpers/publish-seed.ts";

/*
 * The downloads as people find them, in an app that was built with the plugin: the build has fetched pandoc, and the
 * blocks are printed by the plugins they belong to.
 */

const BLOCKS = `
## Blocks

\`\`\`motion
---
votes: 7/2/1
status: accepted
---
We buy **ten** chairs.
\`\`\`

\`\`\`todo
---
status: open
---
Ask for offers.

Three of them.
\`\`\`

\`\`\`todos
status: [open]
\`\`\`

\`\`\`calendar
---
range: P14D
calendars: [type]
---
\`\`\`

- [x] Send the minutes

| Item | Cost |
| --- | --- |
| Chairs | 40 € |
`;

test.beforeEach(async ({ page }) => {
	const enabled = await page.request.get(
		"/test/plugin-pages?active=builtin:people,builtin:motions,builtin:todos,builtin:calendar,tingbok:office-export",
	);
	expect(enabled.status(), await enabled.text()).toBe(200);
});

async function publish(page: Page): Promise<Published & { motion: string }> {
	const response = await page.request.post("/test/confidential", {
		data: { ...SEED_BODY, source: `${SEED_BODY.source}${BLOCKS}` },
	});
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as Published & { motion: string };
}

/** Follows a download link of the page and reads the document. */
async function download(page: Page, name: string, format: "docx" | "odt") {
	const href = await page
		.getByRole("link", { name, exact: true })
		.getAttribute("href");
	const response = await page.request.get(href!);
	expect(response.status(), href!).toBe(200);
	expect(response.headers()["content-disposition"]).toContain(`.${format}"`);
	return readOffice(await response.body(), format);
}

test("a visitor downloads a published protocol without JavaScript, with all its blocks and nothing internal", async ({
	page,
	browser,
	expectAccessible,
	gotoHydrated,
}) => {
	const { publicPath, slug, motion } = await publish(page);
	await gotoHydrated(publicPath);
	await expectAccessible();

	const context = await browser.newContext({ javaScriptEnabled: false });
	const visitor = await context.newPage();
	await visitor.goto(publicPath);
	await expect(
		visitor.getByRole("link", { name: /internal version for/ }),
	).toHaveCount(0);
	for (const [name, format] of [
		["Download for Word", "docx"],
		["Download for LibreOffice", "odt"],
	] as const) {
		const { text } = await download(visitor, name, format);
		for (const part of [
			PUBLIC_MARKER,
			"The motion text.",
			"We buy ten chairs.",
			"7 for, 2 against",
			"Ask for offers.",
			"Three of them.",
			"Send the minutes",
			"40 €",
			"Personnel matter",
		])
			expect(text).toContain(part);
		for (const hidden of ALL_INTERNAL_MARKERS)
			expect(text).not.toContain(hidden);
		expect(text).not.toContain("[object");
	}

	// One block has an address of its own.
	const block = await visitor.request.get(
		`/api/v1/plugins/tingbok/office-export/protocols/${slug}/blocks/${motion}/export.odt`,
	);
	expect(block.headers()["content-disposition"]).toContain(
		`filename="${slug}-${motion}.odt"`,
	);
	const { text } = await readOffice(await block.body(), "odt");
	expect(text).toContain("The motion text.");
	expect(text).not.toContain(PUBLIC_MARKER);
	await context.close();
});

test("who may read internal parts also gets the internal version, and nobody else does", async ({
	page,
	browser,
	gotoHydrated,
	expectAccessible,
}) => {
	const { slug } = await publish(page);
	await signInAdmin(page, "Otto Office");
	await gotoHydrated(`/protocols/${slug}`);
	await expectAccessible();
	const { text } = await download(
		page,
		"Download the internal version for Word",
		"docx",
	);
	expect(text).toContain(INTERNAL_MARKERS.fence);
	expect(text).toContain("Internal version, not for distribution");

	const context = await browser.newContext();
	const refused = await context.request.get(
		`/api/v1/plugins/tingbok/office-export/protocols/${slug}/export.docx?version=internal`,
	);
	expect(refused.status()).toBe(403);
	await context.close();
});
