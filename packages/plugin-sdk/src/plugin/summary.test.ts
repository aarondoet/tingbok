import { describe, expect, it } from "vitest";
import { summarySection, summaryText } from "./summary.ts";

describe("summaryText", () => {
	it("keeps a text on one line and escapes what Markdown reads", () => {
		expect(summaryText("  a\n# b [c](d) <i> *e* ")).toBe(
			"a \\# b \\[c\\](d) \\<i\\> \\*e\\*",
		);
	});
});

describe("summarySection", () => {
	it("lists the fields that have a value", () => {
		expect(
			summarySection("T-1", [
				["Status", "open"],
				["Weight", 0],
				["Due", null],
				["Start", undefined],
				["Note", ""],
			]),
		).toBe("### T-1\n\n- **Status:** open\n- **Weight:** 0");
	});

	it("is only a heading without any value", () => {
		expect(summarySection("T-1", [["Due", null]])).toBe("### T-1");
	});
});
