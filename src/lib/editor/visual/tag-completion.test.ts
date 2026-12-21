import { describe, expect, it } from "vitest";
import { completeTag, tagContextAt, tagOptions } from "./tag-completion.ts";

describe("tagContextAt", () => {
	it("reads the word after a # that starts a word, up to the caret", () => {
		expect(tagContextAt("Met about #Bud", 14)).toEqual({
			from: 10,
			to: 14,
			typed: "Bud",
		});
	});

	it("offers the context of a bare # too", () => {
		expect(tagContextAt("#", 1)).toEqual({ from: 0, to: 1, typed: "" });
	});

	it("reads only the text before the caret", () => {
		expect(tagContextAt("#Budget rest", 3)).toEqual({
			from: 0,
			to: 3,
			typed: "Bu",
		});
	});

	it("is not a tag inside a word, a path, a fragment or after another #", () => {
		expect(tagContextAt("a#Budget", 8)).toBeUndefined();
		expect(tagContextAt("a/#Budget", 9)).toBeUndefined();
		expect(tagContextAt("&#Budget", 8)).toBeUndefined();
		expect(tagContextAt("##Budget", 8)).toBeUndefined();
	});

	it("is absent when no # is before the caret", () => {
		expect(tagContextAt("Budget", 6)).toBeUndefined();
		expect(tagContextAt("# Heading", 9)).toBeUndefined();
	});
});

describe("tagOptions", () => {
	it("lists each tag once, sorted, that starts with what is typed, ignoring case", () => {
		expect(
			tagOptions(["Personal", "Budget", "budget-2026", "Budget"], "bu"),
		).toEqual(["Budget", "budget-2026"]);
	});

	it("lists every tag for a bare #", () => {
		expect(tagOptions(["B", "A"], "")).toEqual(["A", "B"]);
	});

	it("is empty when nothing starts with what is typed", () => {
		expect(tagOptions(["Budget"], "x")).toEqual([]);
	});
});

describe("completeTag", () => {
	it("replaces the typed word with the tag and puts the caret after it", () => {
		const context = { from: 10, to: 14, typed: "Bud" };
		expect(
			completeTag("Met about #Bud and more", context, 14, "Budget"),
		).toEqual({
			source: "Met about #Budget and more",
			caret: 17,
		});
	});
});
