import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

/**
 * Asserts that every link on `page` works without JavaScript: it has a real `href` (not empty, `#`
 * or `javascript:`), and no anchor poses as a button. A deliberately JavaScript-only link on a
 * no-JavaScript path fails the suite through this check.
 */
export async function expectNoScriptOnlyLinks(page: Page): Promise<void> {
	const offenders = await page.locator("a").evaluateAll((anchors) =>
		anchors
			.filter((a) => {
				const href = a.getAttribute("href") ?? "";
				return (
					href.trim() === "" ||
					href.trim() === "#" ||
					/^javascript:/i.test(href.trim()) ||
					a.getAttribute("role") === "button" ||
					a.hasAttribute("onclick")
				);
			})
			.map((a) => a.outerHTML),
	);
	expect(offenders, "links that need JavaScript").toEqual([]);
}
