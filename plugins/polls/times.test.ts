import { Temporal } from "@tingbok/plugin-sdk/time";
import { expect, it } from "vitest";
import { instantOf, inZone, remindAt, wallText, wallTime } from "./times.ts";

const BERLIN = "Europe/Berlin";

it("reads wall-clock times, and nothing else", () => {
	expect(wallText(wallTime("2027-03-20T18:30")!)).toBe("2027-03-20T18:30");
	for (const text of [
		"",
		"2027-03-20",
		"2027-02-30T10:00",
		"2027-03-20T18:30Z",
	])
		expect(wallTime(text), text).toBeUndefined();
});

it("keeps the time of day over a change of the clocks", () => {
	// The clocks go forward on 28 March 2027 and back on 31 October 2027.
	expect(instantOf("2027-03-27T18:00", BERLIN).toString()).toBe(
		"2027-03-27T17:00:00Z",
	);
	expect(instantOf("2027-03-28T18:00", BERLIN).toString()).toBe(
		"2027-03-28T16:00:00Z",
	);
	expect(remindAt("2027-03-28T18:00", BERLIN).toString()).toBe(
		"2027-03-27T17:00:00Z",
	);
	// 02:30 is skipped in March, and there twice in October.
	expect(instantOf("2027-03-28T02:30", BERLIN).toString()).toBe(
		"2027-03-28T01:30:00Z",
	);
	expect(instantOf("2027-10-31T02:30", BERLIN).toString()).toBe(
		"2027-10-31T00:30:00Z",
	);
});

it("tells the time of a date on the clocks of another time zone", () => {
	const at = inZone("2027-03-28T18:00", BERLIN, "America/New_York");
	expect(at.equals(Temporal.PlainDateTime.from("2027-03-28T12:00"))).toBe(true);
	// The clocks of New York changed two weeks earlier.
	expect(wallText(inZone("2027-03-20T18:00", BERLIN, "America/New_York"))).toBe(
		"2027-03-20T13:00",
	);
	expect(wallText(inZone("2027-03-20T18:00", BERLIN, BERLIN))).toBe(
		"2027-03-20T18:00",
	);
});
