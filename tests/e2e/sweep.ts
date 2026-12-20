import type { Page } from "@playwright/test";
import { expectNoAxeViolations } from "../helpers/axe-e2e.ts";
import { emulatePointer, expectTargetSizes } from "../helpers/target-size.ts";
import { expect } from "./test.ts";

/** A phone in portrait: the layout most touch screens get. */
const PHONE = { width: 390, height: 844 };

/**
 * Checks the open page as the accessibility sweep does: axe in the light and the dark theme, and the size of
 * every target, first with a mouse and then with touch. With touch the page is checked on a phone, with its
 * menu closed and open, and the targets also as wide as it was.
 */
export async function sweep(page: Page): Promise<void> {
	const desktop = page.viewportSize()!;
	await axeInBothThemes(page);
	await expectTargetSizes(page, "fine");

	await emulatePointer(page, "coarse");
	await expectTargetSizes(page, "coarse");
	await page.setViewportSize(PHONE);
	await axeInBothThemes(page);
	await expectTargetSizes(page, "coarse");
	// The public pages have no menu.
	const menu = page.locator("header > details > summary");
	if ((await menu.count()) > 0) {
		await menu.click();
		await expect(page.locator("header > details")).toHaveAttribute("open");
		// The open menu lies over the page, so only the header is checked.
		await expectNoAxeViolations(page, "header");
		await expectTargetSizes(page, "coarse");
	}
	await page.setViewportSize(desktop);
	await emulatePointer(page, "fine");
}

async function axeInBothThemes(page: Page): Promise<void> {
	for (const colorScheme of ["light", "dark"] as const) {
		await page.emulateMedia({ colorScheme });
		await expectNoAxeViolations(page);
	}
}
