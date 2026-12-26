import { describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };
import { daysOf, intervalOf } from "./type-form.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_todos_", Object.keys(en)),
);

describe("typed days", () => {
	it("are separated by commas, semicolons or spaces, each counted once", () => {
		expect(daysOf("7, 1,0")).toEqual([7, 1, 0]);
		expect(daysOf(" 7; 1 1 ,")).toEqual([7, 1]);
	});

	it("may be none", () => {
		expect(daysOf("  ")).toEqual([]);
	});

	it("are whole numbers up to ten years, at most ten of them", () => {
		for (const text of [
			"one",
			"-1",
			"1.5",
			"3651",
			"1 2 3 4 5 6 7 8 9 10 11",
		]) {
			expect(daysOf(text)).toBeUndefined();
		}
	});
});

describe("a typed number of days between repeats", () => {
	it("is at least one", () => {
		expect(intervalOf(" 7 ")).toBe(7);
		for (const text of ["", "0", "x", "3651"]) {
			expect(intervalOf(text)).toBeUndefined();
		}
	});
});
