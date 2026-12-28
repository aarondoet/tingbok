import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import { timezoneText } from "./zone.ts";

const instant = (text: string) => Temporal.Instant.from(text);
const linesOf = (zone: string, at: string) =>
	timezoneText(zone, instant(at), instant(at)).split("\r\n");

describe("timezoneText", () => {
	it("writes the changes of the clocks by the clock before them, for twenty years", () => {
		const lines = linesOf("Europe/Berlin", "2027-01-04T17:00:00Z");
		expect(lines.slice(0, 6)).toEqual([
			"BEGIN:VTIMEZONE",
			"TZID:Europe/Berlin",
			"BEGIN:STANDARD",
			"DTSTART:20261025T030000",
			"TZOFFSETFROM:+0200",
			"TZOFFSETTO:+0100",
		]);
		expect(lines).toContain("DTSTART:20270328T020000");
		expect(lines).toContain("RDATE:20271031T030000");
		// The last change before 4 January 2047.
		expect(lines).toContain("RDATE:20461028T030000");
		expect(lines.join("\n")).not.toContain("2047");
		expect(lines.at(-1)).toBe("END:VTIMEZONE");
	});

	it("describes a zone without changes by its offset", () => {
		expect(linesOf("+05:30", "2027-01-04T17:00:00Z")).toEqual([
			"BEGIN:VTIMEZONE",
			"TZID:+05:30",
			"BEGIN:STANDARD",
			"DTSTART:19700101T000000",
			"TZOFFSETFROM:+0530",
			"TZOFFSETTO:+0530",
			"END:STANDARD",
			"END:VTIMEZONE",
		]);
	});

	it("stops at the last change of a zone that gave them up", () => {
		expect(linesOf("Asia/Tokyo", "2027-01-04T17:00:00Z")).toEqual([
			"BEGIN:VTIMEZONE",
			"TZID:Asia/Tokyo",
			"BEGIN:STANDARD",
			expect.stringMatching(/^DTSTART:1951/),
			"TZOFFSETFROM:+1000",
			"TZOFFSETTO:+0900",
			"END:STANDARD",
			"END:VTIMEZONE",
		]);
	});

	it("writes offsets west of Greenwich", () => {
		expect(linesOf("America/New_York", "2027-01-04T17:00:00Z")).toContain(
			"TZOFFSETTO:-0500",
		);
	});

	it("writes the offsets of old with their seconds, from before the first change", () => {
		const lines = linesOf("Europe/Amsterdam", "1800-01-01T00:00:00Z");
		expect(lines.some((line) => /^TZOFFSETTO:\+00\d{4}$/.test(line))).toBe(
			true,
		);
	});
});
