import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import {
	areDistinct,
	checkOptions,
	compactOf,
	countsFrom,
	countsOfCompact,
	isNamed,
	MODES,
	namesOf,
	nothingTyped,
	noVotes,
	OPTIONS,
	OPTIONS_MAX,
	plus,
	sumOf,
	totalOf,
	voteTimeOf,
} from "./model.ts";
import { votesPage } from "./paths.ts";

describe("typed counts", () => {
	it("take whole numbers, and nothing typed is no vote", () => {
		expect(countsFrom(nothingTyped())).toEqual(noVotes());
		expect(countsFrom({ for: " 12 ", against: "007", abstain: "" })).toEqual({
			for: 12,
			against: 7,
			abstain: 0,
		});
	});

	it.each(["-1", "1.5", "two", "1234567", "1e3"])("refuse %s", (against) => {
		expect(countsFrom({ for: "1", against, abstain: "" })).toBeUndefined();
	});
});

describe("the counts of a vote", () => {
	it("are written like the votes of a motion", () => {
		const counts = { for: 7, against: 2, abstain: 1 };
		expect(compactOf(counts)).toBe("7/2/1");
		expect(countsOfCompact("7/2/1")).toEqual(counts);
		expect(totalOf(counts)).toBe(10);
		expect(plus(counts, { for: 1, against: 0, abstain: 3 })).toEqual({
			for: 8,
			against: 2,
			abstain: 4,
		});
	});

	it("add up what each voter stands for", () => {
		expect(
			sumOf(OPTIONS, [
				{ option: "for", heads: 1, weight: 10 },
				{ option: "against", heads: 3, weight: 5 },
				{ option: "for", heads: 2, weight: 7 },
			]),
		).toEqual({
			heads: { for: 3, against: 3, abstain: 0 },
			weights: { for: 17, against: 5, abstain: 0 },
		});
	});

	it("add up the options of another plugin, also those nobody chose", () => {
		const { heads } = sumOf(
			["red", "blue"],
			[{ option: "blue", heads: 2, weight: 1 }],
		);
		expect(heads).toEqual({ red: 0, blue: 2 });
		expect(plus(heads, { red: 1 })).toEqual({ red: 1, blue: 2 });
	});

	it("list the names of a named vote", () => {
		expect(
			namesOf([
				{ option: "against", name: "ben" },
				{ option: "for", name: "ada" },
				{ option: "against", name: "cleo" },
			]),
		).toEqual({ for: ["ada"], against: ["ben", "cleo"], abstain: [] });
	});
});

describe("the options of another plugin", () => {
	const option = (id: string, label = "A colour") => ({ id, label });

	it("are two or more, each with an id of its own and a label", () => {
		expect(() =>
			checkOptions([option("red"), option("light-blue_2")]),
		).not.toThrow();
	});

	it.each([
		["one option", [option("red")]],
		[
			"too many",
			Array.from({ length: OPTIONS_MAX + 1 }, (_, i) => option(`o${i}`)),
		],
		["the same id twice", [option("red"), option("red", "Another")]],
		["no label", [option("red"), option("blue", " ")]],
		["a space in an id", [option("red"), option("light blue")]],
		["a name every object has", [option("red"), option("__proto__")]],
		["a long id", [option("red"), option("x".repeat(65))]],
	])("are refused with %s", (_, options) => {
		expect(() => checkOptions(options)).toThrow(RangeError);
	});
});

it("knows the modes that name the voters", () => {
	expect(MODES.filter(isNamed)).toEqual(["roll-call", "named"]);
});

it("tells names apart without looking at their case", () => {
	expect(areDistinct(["Ada", "Ben"])).toBe(true);
	expect(areDistinct(["Ada", "ada"])).toBe(false);
});

describe("the time of a vote", () => {
	const at = (instant: string, date: string, zone = "Europe/Berlin") =>
		voteTimeOf(date, Temporal.Instant.from(instant), zone);

	it("is the wall-clock time where the meeting is, on its day", () => {
		expect(at("2026-12-24T17:30:59Z", "2026-12-24")).toBe("18:30");
		expect(at("2026-12-24T17:30:59Z", "2026-12-24T18:00")).toBe("18:30");
		// Late in the evening it is the next day in Berlin already.
		expect(at("2026-12-23T23:30:00Z", "2026-12-24")).toBe("00:30");
	});

	it("follows the clock change", () => {
		expect(at("2026-10-25T00:30:00Z", "2026-10-25")).toBe("02:30");
		expect(at("2026-10-25T01:30:00Z", "2026-10-25")).toBe("02:30");
		expect(at("2026-03-29T01:00:00Z", "2026-03-29")).toBe("03:00");
	});

	it("is unknown on another day", () => {
		expect(at("2026-12-25T17:30:00Z", "2026-12-24")).toBeUndefined();
		expect(at("2026-12-24T23:30:00Z", "2026-12-24")).toBeUndefined();
	});
});

it("links to the votes of a protocol, and to a motion on that page", () => {
	expect(votesPage("p1")).toBe("/x/tingbok/ballots/votes?protocol=p1");
	expect(votesPage("p1", "M-3")).toBe(
		"/x/tingbok/ballots/votes?protocol=p1&motion=M-3",
	);
});
