import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { coverageExclude } from "../../vitest.config.ts";

describe("COVERAGE_EXCEPTIONS.md", () => {
	it("lists exactly the coverage exclusions of vitest.config.ts", () => {
		const text = readFileSync("COVERAGE_EXCEPTIONS.md", "utf8");
		const section = text.slice(
			text.indexOf("## Excluded paths"),
			text.indexOf("## Inline ignore comments"),
		);
		const listed = [...section.matchAll(/^\| `([^`]+)` \|/gm)].map(
			(match) => match[1],
		);
		expect(listed.toSorted()).toEqual(coverageExclude.toSorted());
	});
});
