import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { AXE_TAGS, formatViolations } from "./axe-rules.ts";

/** End-to-end tests: runs axe on the whole page and fails on any violation. */
export async function expectNoAxeViolations(page: Page): Promise<void> {
	const { violations } = await new AxeBuilder({ page })
		.withTags(AXE_TAGS)
		.analyze();
	expect(violations, formatViolations(violations)).toEqual([]);
}
