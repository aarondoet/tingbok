import { describe, expect, it } from "vitest";
import {
	damerauLevenshtein,
	maxDistanceFor,
	suggestReplacements,
} from "./suggest.ts";

describe("damerauLevenshtein", () => {
	it.each([
		["", "", 0],
		["abc", "", 3],
		["", "abc", 3],
		["abc", "abc", 0],
		["kitten", "sitting", 3],
		["ann", "anna", 1],
		["anan", "anna", 1],
		["teh", "the", 1],
		["ca", "abc", 2],
		["ab", "ba", 1],
		["héllo", "hello", 1],
		["😀a", "a", 1],
	])("distance of %j and %j is %i", (a, b, expected) => {
		expect(damerauLevenshtein(a, b)).toBe(expected);
		expect(damerauLevenshtein(b, a)).toBe(expected);
	});
});

describe("maxDistanceFor", () => {
	it("tolerates one edit up to four characters and two above", () => {
		expect(maxDistanceFor(1)).toBe(1);
		expect(maxDistanceFor(4)).toBe(1);
		expect(maxDistanceFor(5)).toBe(2);
		expect(maxDistanceFor(12)).toBe(2);
	});
});

describe("suggestReplacements", () => {
	const people = ["anna", "anton", "berta", "maxi", "jonas"];

	it.each([
		["exact match, any case", "ANNA", ["anna"]],
		["a prefix, case-insensitive", "Ann", ["anna"]],
		["one edit for a short value", "maxy", ["maxi"]],
		["a transposition of a short value", "mxai", ["maxi"]],
		["two edits for a longer value", "jonass", ["jonas"]],
		["nothing close enough", "zzzz", []],
		["an empty value gets none", "", []],
	])("%s", (_name, value, expected) => {
		expect(suggestReplacements(value, people, { max: 5 })).toEqual(expected);
	});

	it("ranks exact, then prefix, then close matches", () => {
		const candidates = ["bana", "anabel", "ana-maria", "ana"];
		expect(suggestReplacements("ana", candidates, { max: 5 })).toEqual([
			"ana",
			"anabel",
			"ana-maria",
			"bana",
		]);
	});

	it("orders close matches by distance, then by the caller's order", () => {
		// For "abcde" (up to two edits): "abcdx" is one edit away, "xbcdez" two.
		const farther = "xbcdez";
		const nearer = "abcdx";
		expect(suggestReplacements("abcde", [farther, nearer], { max: 5 })).toEqual(
			[nearer, farther],
		);
		// Equal distance keeps the caller's order.
		expect(
			suggestReplacements("abcd", ["abcf", "abcx", "abce", "abzz"], { max: 5 }),
		).toEqual(["abcf", "abcx", "abce"]);
	});

	it("keeps the caller's order for ties", () => {
		expect(suggestReplacements("bert", ["berta", "berti"], { max: 5 })).toEqual(
			["berta", "berti"],
		);
		expect(suggestReplacements("bert", ["berti", "berta"], { max: 5 })).toEqual(
			["berti", "berta"],
		);
	});

	it("returns at most max candidates", () => {
		const many = ["ann1", "ann2", "ann3", "ann4", "ann5", "ann6", "ann7"];
		expect(suggestReplacements("ann", many, { max: 5 })).toHaveLength(5);
		expect(suggestReplacements("ann", many, { max: 2 })).toEqual([
			"ann1",
			"ann2",
		]);
		expect(suggestReplacements("ann", many, { max: 0 })).toEqual([]);
	});

	it("offers a duplicate candidate once", () => {
		expect(
			suggestReplacements("anna", ["anna", "ANNA", "anna"], { max: 5 }),
		).toEqual(["anna", "ANNA"]);
	});
});
