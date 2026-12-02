import { describe, expect, it } from "vitest";
import { coverageMarkdown } from "../../scripts/coverage-summary.ts";

describe("coverageMarkdown", () => {
	it("renders a table and marks every metric below 100%", () => {
		const metric = (covered: number, total: number) => ({
			covered,
			total,
			pct: (covered / total) * 100,
		});
		const markdown = coverageMarkdown({
			statements: metric(10, 10),
			branches: metric(1, 2),
			functions: metric(3, 3),
			lines: metric(8, 8),
		});
		expect(markdown).toContain("| statements | 10 / 10 | 100% ✅ |");
		expect(markdown).toContain("| branches | 1 / 2 | 50% ❌ |");
	});
});
