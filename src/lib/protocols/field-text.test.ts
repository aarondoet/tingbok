import { describe, expect, it } from "vitest";
import { fieldTextOf } from "./field-text.ts";

describe("fieldTextOf", () => {
	it.each([
		["text", "Garden", "Garden"],
		["a number", 3, "3"],
		["no value", null, ""],
		["a list", ["anna", null, "bea"], "anna, bea"],
		[
			"an object",
			{ for: 3, against: null, abstain: [1, 2] },
			"for: 3, abstain: 1, 2",
		],
		["an empty object", {}, ""],
	])("writes %s as a line of text", (_name, value, text) => {
		expect(fieldTextOf(value)).toBe(text);
	});
});
