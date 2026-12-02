import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import {
	formatInstant,
	formatPlainDate,
	formatPlainDateTime,
	parseInstant,
	parsePlainDate,
	parsePlainDateTime,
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
