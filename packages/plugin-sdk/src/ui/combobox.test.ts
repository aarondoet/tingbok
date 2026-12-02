import { describe, expect, it } from "vitest";
import { filterOptions, moveActive } from "./combobox.ts";

const options = [
	{ value: "a", label: "Ada Lovelace" },
	{ value: "b", label: "Alan Turing", disabled: true },
	{ value: "c", label: "Grace Hopper" },
];

describe("filterOptions", () => {
	it("keeps the options whose label contains the text, ignoring case and spaces", () => {
		expect(filterOptions(options, "  ")).toBe(options);
		expect(filterOptions(options, " LOVE ").map((o) => o.value)).toEqual(["a"]);
		expect(filterOptions(options, "a").map((o) => o.value)).toEqual([
			"a",
			"b",
			"c",
		]);
		expect(filterOptions(options, "zz")).toEqual([]);
	});
});

describe("moveActive", () => {
	it("moves to the next enabled option, wrapping around", () => {
		expect(moveActive(options, -1, 1)).toBe(0);
		expect(moveActive(options, 0, 1)).toBe(2);
		expect(moveActive(options, 2, 1)).toBe(0);
		expect(moveActive(options, -1, -1)).toBe(2);
		expect(moveActive(options, 2, -1)).toBe(0);
		expect(moveActive(options, 0, -1)).toBe(2);
	});

	it("finds nothing without enabled options", () => {
		expect(moveActive([], -1, 1)).toBe(-1);
		expect(moveActive([options[1]!], -1, 1)).toBe(-1);
	});
});
