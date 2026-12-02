import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { AXE_TAGS, formatViolations } from "./axe-rules.ts";

/**
 * End-to-end tests: runs axe on the whole page and fails on any violation. axe is JavaScript, so
 * in the no-js project it analyses the same URL in a fresh page with JavaScript enabled; the pages
 * that must work without JavaScript are rendered on the server, so their markup is the same.
 * Running finite animations (e.g. a fading-in dialog) finish first, so axe sees the final colours.
 */
export async function expectNoAxeViolations(page: Page): Promise<void> {
	const scriptsAllowed = test.info().project.use.javaScriptEnabled !== false;
	let target = page;
	if (!scriptsAllowed) {
		const browser = page.context().browser()!;
		const context = await browser.newContext({ javaScriptEnabled: true });
		target = await context.newPage();
		await target.goto(page.url());
	}
	try {
		await target.evaluate(() =>
			Promise.all(
				document
					.getAnimations()
					.filter(
						(animation) =>
							animation.effect?.getTiming().iterations !== Infinity,
					)
					.map((animation) => animation.finished.catch(() => undefined)),
			),
		);
		const { violations } = await new AxeBuilder({ page: target })
			.withTags(AXE_TAGS)
			.analyze();
		expect(violations, formatViolations(violations)).toEqual([]);
	} finally {
		if (target !== page) await target.context().close();
	}
}
