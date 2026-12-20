import { expectNoAxeViolations } from "../helpers/axe-e2e.ts";
import { emulatePointer, expectTargetSizes } from "../helpers/target-size.ts";
import { expect, test } from "./test.ts";

// The e2e helpers themselves, on static pages (the app shell gets its own axe sweep).
test.describe("axe", () => {
	test("passes an accessible page", async ({ page, expectAccessible }) => {
		await page.setContent(
			'<!doctype html><html lang="en"><head><title>Test</title></head><body><main><h1>Test</h1></main></body></html>',
		);
		await expectAccessible();
	});

	test("fails on a violation and names the rule", async ({ page }) => {
		await page.setContent(
			'<!doctype html><html lang="en"><head><title>Test</title></head><body><main><h1>Test</h1><img src="x.png"></main></body></html>',
		);
		await expect(expectNoAxeViolations(page)).rejects.toThrow(/image-alt/);
	});
});

test(
	"axe checks the page as it is without JavaScript, its notices included",
	{ tag: ["@no-js"] },
	async ({ page, javaScriptEnabled }) => {
		await page.setContent(
			'<!doctype html><html lang="en"><head><title>Test</title></head><body><main><h1>Test</h1><noscript><p>Off <img src="x.png"></p></noscript></main></body></html>',
		);
		if (javaScriptEnabled) return expectNoAxeViolations(page);
		await expect(expectNoAxeViolations(page)).rejects.toThrow(/image-alt/);
		await expect(page.locator("noscript > p")).toBeVisible();
	},
);

test.describe("target sizes", () => {
	const FINE = '<button style="width:30px;height:30px">A</button>';

	test("finds a target that is too small for the pointer", async ({ page }) => {
		await page.setContent(
			`${FINE}<button style="width:60px;height:20px;padding:0">B</button>`,
		);
		await expect(expectTargetSizes(page, "fine")).rejects.toThrow(/60×20/);
		await page.setContent(FINE);
		await expectTargetSizes(page, "fine");
		await emulatePointer(page, "coarse");
		expect(
			await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
		).toBe(true);
		await expect(expectTargetSizes(page, "coarse")).rejects.toThrow(/30×30/);
	});

	test("accepts a declared touch size, but none below the compact minimum", async ({
		page,
	}) => {
		await page.setContent(
			FINE.replace("<button", '<button class="pointer-coarse:size-8"'),
		);
		await expectTargetSizes(page, "coarse");
		await page.setContent(
			'<button class="pointer-coarse:size-8" style="width:20px;height:20px;padding:0"></button>',
		);
		await expect(expectTargetSizes(page, "coarse")).rejects.toThrow(/20×20/);
	});

	test("leaves out links in a sentence, hidden elements and controls with a large label", async ({
		page,
	}) => {
		await page.setContent(
			`<p>Read <a href="/a">this</a> and <strong><a href="/b">that</a></strong>.</p><button hidden>C</button>
			<label style="display:block;width:99px;height:50px"><input type="checkbox"> Label</label>`,
		);
		await expectTargetSizes(page, "coarse");
		await page.setContent('<p><a href="/a">alone</a> · </p>');
		await expect(expectTargetSizes(page, "fine")).rejects.toThrow(/alone/);
	});
});

test("gotoHydrated returns once the page's JavaScript has taken over", async ({
	page,
	gotoHydrated,
}) => {
	await gotoHydrated("/");
	await expect(page.locator("html")).toHaveAttribute("data-hydrated", "");
	// The theme toggle is shown only once it is mounted.
	await expect(page.getByLabel("Theme")).toBeVisible({ timeout: 1 });
});
