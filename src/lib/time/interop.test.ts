import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { dateFromInstant, instantFromDate } from "./interop.ts";

describe("Date interop", () => {
	it("round-trips an instant at millisecond precision", () => {
		const instant = Temporal.Instant.from("2026-03-29T01:30:00.123Z");
		const date = dateFromInstant(instant);
		expect(date.toISOString()).toBe("2026-03-29T01:30:00.123Z");
		expect(instantFromDate(date).equals(instant)).toBe(true);
	});

	it("truncates sub-millisecond digits", () => {
		const instant = Temporal.Instant.from("2026-10-25T00:59:59.999999Z");
		expect(dateFromInstant(instant).toISOString()).toBe(
			"2026-10-25T00:59:59.999Z",
		);
	});

	it("rejects an invalid Date", () => {
		const invalid = dateFromInstant(Temporal.Instant.fromEpochMilliseconds(0));
		invalid.setTime(Number.NaN);
		expect(() => instantFromDate(invalid)).toThrow(RangeError);
	});
});
