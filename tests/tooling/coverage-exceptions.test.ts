import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { coverageExclude } from "../../vitest.config.ts";
import { officialCoverageExclude } from "../../vitest.official.config.ts";

describe("COVERAGE_EXCEPTIONS.md", () => {
	it("lists exactly the coverage exclusions of vitest.config.ts and vitest.official.config.ts", () => {
		const text = readFileSync("COVERAGE_EXCEPTIONS.md", "utf8");
		const listed = (from: string, to?: string) =>
			[
				...text
					.slice(text.indexOf(from), to ? text.indexOf(to) : undefined)
					.matchAll(/^\| `([^`]+)` \|/gm),
			]
				.map((match) => match[1])
				.toSorted();
		expect(listed("## Excluded paths", "## Inline ignore comments")).toEqual(
			coverageExclude.toSorted(),
		);
		expect(listed("## Official plugins")).toEqual(
			officialCoverageExclude.toSorted(),
		);
	});
});
