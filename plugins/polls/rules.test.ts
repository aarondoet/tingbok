import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import {
	answersOf,
	best,
	type OptionInput,
	optionsOf,
	tally,
} from "./rules.ts";
import { type Answers, LABEL_MAX, OPTIONS_MAX } from "./types.ts";

const AT = {
	now: Temporal.Instant.from("2027-03-27T12:00:00Z"),
	timeZone: "Europe/Berlin",
};
const dates = (...options: OptionInput[]) => optionsOf("dates", options, AT);
const labels = (...all: string[]) =>
	optionsOf(
		"question",
		all.map((label) => ({ label })),
		AT,
	);

describe("the options of a new poll", () => {
	it("are dates in their order in time", () => {
		expect(
			dates(
				{ start: "2027-04-02T18:00", end: "2027-04-02T20:00" },
				{ start: "2027-04-02T18:00" },
				{ start: "2027-03-28T18:00" },
			),
		).toEqual({
			options: [
				{ id: "o1", start: "2027-03-28T18:00" },
				{ id: "o2", start: "2027-04-02T18:00" },
				{ id: "o3", start: "2027-04-02T18:00", end: "2027-04-02T20:00" },
			],
		});
	});

	it("are answers in the order they were given", () => {
		expect(labels(" Tea ", "Coffee")).toEqual({
			options: [
				{ id: "o1", label: "Tea" },
				{ id: "o2", label: "Coffee" },
			],
		});
	});

	it("are refused when somebody could not choose between them", () => {
		const good = { start: "2027-04-02T18:00" };
		expect(dates(good)).toEqual({ problem: "options-few" });
		expect(
			labels(...Array.from({ length: OPTIONS_MAX + 1 }, (_, at) => `${at}`)),
		).toEqual({ problem: "options-many" });
		expect(dates(good, {})).toEqual({ problem: "slot" });
		expect(dates(good, { start: "2027-04-31T18:00" })).toEqual({
			problem: "slot",
		});
		for (const end of ["", "2027-04-02T18:00", "2027-04-01T19:00"])
			expect(dates(good, { ...good, end }), end).toEqual({ problem: "slot" });
		expect(dates(good, good)).toEqual({ problem: "twice" });
		// 13:00 in Berlin is now.
		expect(dates(good, { start: "2027-03-27T13:00" })).toEqual({
			problem: "slot-past",
		});
		expect(dates(good, { start: "2027-03-27T13:01" })).toHaveProperty(
			"options",
		);
		expect(labels("Tea", " ")).toEqual({ problem: "label" });
		expect(optionsOf("question", [{}, { label: "Tea" }], AT)).toEqual({
			problem: "label",
		});
		expect(labels("Tea", "x".repeat(LABEL_MAX + 1))).toEqual({
			problem: "label",
		});
		expect(labels("Tea", "Tea ")).toEqual({ problem: "twice" });
	});
});

const options = [{ id: "o1" }, { id: "o2" }, { id: "o3" }];

describe("answers", () => {
	it("say something about each date", () => {
		const poll = { kind: "dates", options, multiple: false } as const;
		const all: Answers = { o1: "yes", o2: "no", o3: "maybe" };
		expect(answersOf(poll, all)).toEqual(all);
		expect(answersOf(poll, { o1: "yes" })).toBeUndefined();
		expect(answersOf(poll, { ...all, o4: "yes" })).toBeUndefined();
	});

	it("choose one option of a question, or several where the poll allows it", () => {
		const one = { kind: "question", options, multiple: false } as const;
		const several = { ...one, multiple: true };
		expect(answersOf(one, { o1: "yes", o2: "no" })).toEqual({ o1: "yes" });
		expect(answersOf(one, {})).toBeUndefined();
		expect(answersOf(one, { o1: "maybe" })).toBeUndefined();
		expect(answersOf(one, { o1: "yes", o2: "yes" })).toBeUndefined();
		expect(answersOf(several, { o1: "yes", o2: "yes" })).toEqual({
			o1: "yes",
			o2: "yes",
		});
		expect(answersOf(several, { x: "yes" })).toBeUndefined();
	});
});

it("counts the answers and finds the dates that suit most", () => {
	const counts = tally(options, [
		{ o1: "yes", o2: "maybe", o3: "no" },
		{ o1: "no", o2: "yes", o3: "yes" },
		{ o1: "yes", o2: "maybe", o3: "yes" },
	]);
	expect(counts).toEqual({
		o1: { yes: 2, maybe: 0 },
		o2: { yes: 1, maybe: 2 },
		o3: { yes: 2, maybe: 0 },
	});
	expect(best(counts)).toEqual(["o2"]);
	const { o1, o3 } = counts as Record<string, { yes: number; maybe: number }>;
	expect(best({ o1: o1!, o3: o3! })).toEqual(["o1", "o3"]);
	// A yes is worth more than a maybe.
	expect(best({ o1: { yes: 1, maybe: 1 }, o2: { yes: 2, maybe: 0 } })).toEqual([
		"o2",
	]);
	expect(best(tally(options, []))).toEqual([]);
});
