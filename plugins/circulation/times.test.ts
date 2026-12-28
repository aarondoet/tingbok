import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import {
	instantOf,
	remindAt,
	suggestedDeadline,
	wallTime,
	wallTimeAt,
} from "./times.ts";

const BERLIN = "Europe/Berlin";

describe("a deadline", () => {
	it("keeps its time of day when the clocks change", () => {
		// Summer time begins on 28 March 2027 and ends on 31 October 2027.
		expect(String(instantOf("2027-03-27T18:00", BERLIN))).toBe(
			"2027-03-27T17:00:00Z",
		);
		expect(String(instantOf("2027-03-28T18:00", BERLIN))).toBe(
			"2027-03-28T16:00:00Z",
		);
		expect(String(instantOf("2027-10-31T18:00", BERLIN))).toBe(
			"2027-10-31T17:00:00Z",
		);
	});

	it("counts a skipped hour from after the change and a repeated one the first time", () => {
		expect(String(instantOf("2027-03-28T02:30", BERLIN))).toBe(
			"2027-03-28T01:30:00Z",
		);
		expect(String(instantOf("2027-10-31T02:30", BERLIN))).toBe(
			"2027-10-31T00:30:00Z",
		);
	});

	it("is reminded of at the same time of day, some days before", () => {
		expect(String(remindAt("2027-03-29T18:00", 2, BERLIN))).toBe(
			"2027-03-27T17:00:00Z",
		);
		expect(String(remindAt("2027-11-01T18:00", 2, BERLIN))).toBe(
			"2027-10-30T16:00:00Z",
		);
	});

	it("is suggested for the end of a day in the zone of the meeting type", () => {
		const late = Temporal.Instant.from("2027-01-05T23:30:00Z");
		expect(suggestedDeadline(late, 7, BERLIN)).toBe("2027-01-13T23:59");
		expect(suggestedDeadline(late, 7, "UTC")).toBe("2027-01-12T23:59");
	});
});

it("reads a wall-clock time, and no other text", () => {
	expect(String(wallTime("2027-01-05T18:30"))).toBe("2027-01-05T18:30:00");
	expect(wallTime("2027-02-30T18:30")).toBeUndefined();
	expect(wallTime("tomorrow")).toBeUndefined();
});

it("tells the wall-clock time of an instant to the minute", () => {
	expect(
		String(wallTimeAt(Temporal.Instant.from("2027-07-01T10:15:59Z"), BERLIN)),
	).toBe("2027-07-01T12:15:00");
});
