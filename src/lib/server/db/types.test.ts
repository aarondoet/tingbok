import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import {
	formatDuration,
	formatInstant,
	formatPlainDate,
	formatPlainDateTime,
	formatPlainTime,
	parseDuration,
	parseInstant,
	parsePlainDate,
	parsePlainDateTime,
	parsePlainTime,
} from "./types.ts";

describe("Temporal column parsers", () => {
	it.each([
		["2026-12-24 18:30:00+00", "2026-12-24T18:30:00Z"],
		["2026-12-24T18:30:00+00:00", "2026-12-24T18:30:00Z"],
		["2026-03-29 00:59:59.999999+00", "2026-03-29T00:59:59.999999Z"],
	])("parses the instant %s", (text, expected) => {
		expect(parseInstant(text).toString()).toBe(expected);
	});

	it.each([
		["2026-12-24 18:30:00", "2026-12-24T18:30:00"],
		["2026-12-24T18:30:00", "2026-12-24T18:30:00"],
		["2026-03-29 02:30:00.123456", "2026-03-29T02:30:00.123456"],
	])("parses the wall-clock time %s", (text, expected) => {
		expect(parsePlainDateTime(text).toString()).toBe(expected);
	});

	it("parses dates", () => {
		expect(parsePlainDate("2026-10-25").toString()).toBe("2026-10-25");
	});

	it("parses wall-clock times", () => {
		expect(parsePlainTime("18:30:00").toString()).toBe("18:30:00");
		expect(parsePlainTime("18:30:00.5").toString()).toBe("18:30:00.5");
	});

	it.each([
		["01:30:00", "PT1H30M"],
		["00:00:00", "PT0S"],
		["00:00:00.5", "PT0.5S"],
		["1 day", "P1D"],
		["1 day 02:00:00", "P1DT2H"],
		["2 days 00:00:00.000001", "P2DT0.000001S"],
		["1 year 2 mons 3 days 04:05:06.789", "P1Y2M3DT4H5M6.789S"],
		["24:00:00", "PT24H"],
		["-01:30:00", "-PT1H30M"],
	])("reads the interval %s as %s", (text, expected) => {
		expect(parseDuration(text).toString()).toBe(expected);
	});

	it("rejects text that is not an interval", () => {
		expect(() => parseDuration("soon")).toThrow(RangeError);
	});
});

describe("Temporal column writers for time and duration", () => {
	it("writes times with microseconds", () => {
		expect(formatPlainTime(Temporal.PlainTime.from("18:30"))).toBe(
			"18:30:00.000000",
		);
	});

	it("writes durations as ISO 8601 that PostgreSQL reads as intervals", () => {
		expect(formatDuration(Temporal.Duration.from("PT1H30M"))).toBe(
			"PT1H30M0.000000S",
		);
		expect(
			formatDuration(Temporal.Duration.from({ minutes: 1, nanoseconds: 999 })),
		).toBe("PT1M0.000000S");
	});
});

describe("Temporal column formatters", () => {
	it("truncates instants to microseconds", () => {
		expect(
			formatInstant(Temporal.Instant.from("2026-03-29T01:00:00.123456789Z")),
		).toBe("2026-03-29T01:00:00.123456Z");
	});

	it("writes ISO calendar values without annotations", () => {
		const date = Temporal.PlainDate.from("2026-12-24").withCalendar("gregory");
		expect(formatPlainDate(date)).toBe("2026-12-24");
		const dateTime = Temporal.PlainDateTime.from(
			"2026-10-25T02:30:00.000000999",
		).withCalendar("gregory");
		expect(formatPlainDateTime(dateTime)).toBe("2026-10-25T02:30:00.000000");
	});
});
