import axe, { type Result } from "axe-core";
import { expect, type Page, test } from "@playwright/test";
import { AXE_TAGS, formatViolations } from "./axe-rules.ts";

/**
 * End-to-end tests: runs axe on the whole page (or `within` the elements of a selector) and fails on any violation. Running finite animations
 * (e.g. a fading-in dialog) finish first, so axe sees the final colours.
 *
 * In the no-js project the page itself is checked, as it was rendered without scripts (its session, its
 * theme, its `<noscript>` notices): Playwright can still evaluate axe there, only timers never fire, so
 * `prepareScriptless` replaces them. That is why this does not use `@axe-core/playwright`, which refuses
 * to run in a page without scripts.
 */
export async function expectNoAxeViolations(
	page: Page,
	within?: string,
): Promise<void> {
	const scriptless = test.info().project.use.javaScriptEnabled === false;
	await page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter(
					(animation) => animation.effect?.getTiming().iterations !== Infinity,
				)
				.map((animation) => animation.finished.catch(() => undefined)),
		),
	);
	if (scriptless) await page.evaluate(prepareScriptless);
	if (!(await page.evaluate(() => "axe" in window)))
		await page.evaluate(axe.source);
	// Only the violations leave the page: the passes of a long page take longer to send than to find.
	const violations = await page.evaluate(
		async ([root, values]): Promise<Result[]> =>
			(
				await (window as unknown as { axe: typeof axe }).axe.run(
					root ?? document,
					{
						runOnly: { type: "tag", values },
						resultTypes: ["violations"],
					},
				)
			).violations,
		[within, AXE_TAGS] as const,
	);
	if (scriptless) await page.evaluate(restoreNotices);
	expect(violations, formatViolations(violations)).toEqual([]);
}

/**
 * Runs in a page without scripts: timers run as microtasks, and the content of each `<noscript>`, which axe
 * takes for hidden, moves into a plain element until `restoreNotices` puts it back.
 */
function prepareScriptless(): void {
	const soon = (run: (...args: unknown[]) => void) => {
		void Promise.resolve().then(() => run());
		return 0;
	};
	window.setTimeout = soon as unknown as typeof window.setTimeout;
	window.requestAnimationFrame = soon as typeof window.requestAnimationFrame;
	for (const notice of document.querySelectorAll("body noscript")) {
		const shown = document.createElement("div");
		shown.dataset.notice = "";
		shown.style.display = "contents";
		shown.append(...notice.childNodes);
		notice.after(shown);
	}
}

/** Puts the content of the `<noscript>` elements back where `prepareScriptless` took it from. */
function restoreNotices(): void {
	for (const shown of document.querySelectorAll("div[data-notice]")) {
		shown.previousElementSibling!.append(...shown.childNodes);
		shown.remove();
	}
}
