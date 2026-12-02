import axe from "axe-core";
import { expect } from "vitest";
import { AXE_TAGS, formatViolations } from "./axe-rules.ts";

/**
 * Component tests: runs axe on a rendered component and fails on any violation.
 * Rules about the whole page (landmarks, the document title) are left to the e2e sweep.
 */
export async function expectNoAxeViolations(
	root: Element = document.body,
): Promise<void> {
	const result = await axe.run(root, {
		runOnly: { type: "tag", values: AXE_TAGS },
		rules: {
			region: { enabled: false },
			"page-has-heading-one": { enabled: false },
		},
	});
	expect(result.violations, formatViolations(result.violations)).toEqual([]);
}
