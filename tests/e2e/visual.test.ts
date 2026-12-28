/**
 * Visual check of the component gallery (project `visual`, light theme, English): a screenshot of
 * every example, compared with the committed baseline in `__screenshots__/`. It catches styling
 * regressions; it is not a coverage metric. The baselines come from CI's Playwright image; run
 * `npm run test:visual` locally (`-- --update-snapshots` after a deliberate change).
 */
import { existsSync } from "node:fs";
import type { Page } from "@playwright/test";
import { GALLERY_EXAMPLES } from "../helpers/gallery.ts";
import { expect, test } from "./test.ts";

async function openGallery(page: Page) {
	await page.goto("/dev/components");
	// The theme toggle's example appears once the page is hydrated.
	await expect(
		page.locator('[data-example="ThemeToggle"]').getByLabel("Theme"),
	).toBeVisible();
}

const example = (page: Page, name: string) =>
	page.locator(`[data-example="${name}"]`);

/**
 * Pixels that may differ, for a picture that machines draw differently with the same browser: the edges of the
 * TimePicker's clock icon are one of two pictures, depending on the machine, also among CI's runners.
 */
const DIFFERENT_PIXELS: Record<string, number> = { TimePicker: 1 };

for (const name of GALLERY_EXAMPLES) {
	test(`the ${name} example looks as before`, async ({ page }) => {
		await openGallery(page);
		await expect(example(page, name)).toHaveScreenshot(`${name}.png`, {
			maxDiffPixels: DIFFERENT_PIXELS[name] ?? 0,
		});
	});
}

test("a style change in a component fails the comparison", async ({
	page,
}, testInfo) => {
	test.skip(
		testInfo.config.updateSnapshots === "all" ||
			testInfo.config.updateSnapshots === "changed",
		"Updating baselines: this test would write the changed screenshot as the baseline.",
	);
	const baseline = testInfo.snapshotPath("Button.png", { kind: "screenshot" });
	expect(existsSync(baseline), `missing baseline ${baseline}`).toBe(true);
	await openGallery(page);
	// What a changed colour class in Button.svelte would do. The style carries the page's nonce, as the
	// app's own styles do: the policy blocks a style element without one.
	await page.evaluate(() => {
		const style = document.createElement("style");
		style.nonce =
			document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce ?? "";
		style.textContent =
			'[data-example="Button"] button { background-color: #b45309 }';
		document.head.append(style);
	});
	await expect(
		expect(example(page, "Button")).toHaveScreenshot("Button.png", {
			timeout: 2_000,
		}),
	).rejects.toThrow(/pixels .* are different/);
});
