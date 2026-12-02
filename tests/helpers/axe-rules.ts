import type { Result } from "axe-core";

/** The rules every component and page must pass: WCAG 2.2 AA plus axe's best practices. */
export const AXE_TAGS = [
	"wcag2a",
	"wcag2aa",
	"wcag21a",
	"wcag21aa",
	"wcag22aa",
	"best-practice",
];

/** Formats axe violations so a failing test names the rule, the impact and the offending nodes. */
export function formatViolations(violations: Result[]): string {
	return violations
		.map(
			(violation) =>
				`${violation.id} (${violation.impact}): ${violation.help}\n` +
				violation.nodes.map((node) => `  ${node.target.join(" ")}`).join("\n"),
		)
		.join("\n");
}
