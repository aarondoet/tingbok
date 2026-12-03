import { expectNoAxeViolations } from "../helpers/axe-e2e.ts";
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

test("gotoHydrated returns once the page's JavaScript has taken over", async ({
	page,
	gotoHydrated,
}) => {
	await gotoHydrated("/");
	await expect(page.locator("html")).toHaveAttribute("data-hydrated", "");
	// The theme toggle is shown only once it is mounted.
	await expect(page.getByLabel("Theme")).toBeVisible({ timeout: 1 });
});
