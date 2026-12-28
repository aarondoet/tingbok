import { describe, expect, it } from "vitest";
import {
	encodeRecurrence,
	ensureTemporalGlobal,
	firstOccurrences,
	formatRule,
	nextOccurrences,
	occurrencesBetween,
	parseRecurrence,
	parseRule,
	RecurrenceError,
	type RuleParts,
} from "./rule.ts";
import { Temporal } from "../time/index.ts";

/** The error code a call throws, or `undefined` when it does not throw. */
function codeOf(run: () => unknown): string | undefined {
	try {
		run();
		return undefined;
	} catch (error) {
		expect(error).toBeInstanceOf(RecurrenceError);
		return (error as RecurrenceError).code;
	}
}

/** The occurrences of a stored rule between two wall-clock dates, as `toString()` strings. */
function between(
	rrule: string,
	dtstart: string,
	from: string,
	to: string,
	exdates: string[] = [],
): string[] {
	const recurrence = parseRecurrence({ rrule, dtstart, exdates });
	return occurrencesBetween(
		recurrence,
		Temporal.PlainDate.from(from),
		Temporal.PlainDate.from(to),
	).map((occurrence) => occurrence.toString());
}

describe("parseRule", () => {
	it.each([
		[
			"FREQ=WEEKLY;BYDAY=MO",
			{
				freq: "WEEKLY",
				interval: 1,
				byDay: [{ weekday: "MO", ordinal: null }],
				bySetPos: [],
				until: null,
				count: null,
			},
		],
		[
			"FREQ=MONTHLY;BYDAY=2TU",
			{
				freq: "MONTHLY",
				interval: 1,
				byDay: [{ weekday: "TU", ordinal: 2 }],
				bySetPos: [],
				until: null,
				count: null,
			},
		],
		[
			"FREQ=WEEKLY;INTERVAL=2;BYDAY=MO",
			{
				freq: "WEEKLY",
				interval: 2,
				byDay: [{ weekday: "MO", ordinal: null }],
				bySetPos: [],
				until: null,
				count: null,
			},
		],
		[
			"FREQ=WEEKLY;INTERVAL=2;BYDAY=FR",
			{
				freq: "WEEKLY",
				interval: 2,
				byDay: [{ weekday: "FR", ordinal: null }],
				bySetPos: [],
				until: null,
				count: null,
			},
		],
	] as const)("reads the pattern %s", (rrule, expected) => {
		expect(parseRule(rrule)).toEqual(expected);
	});

	it("reads the parts in any order", () => {
		expect(parseRule("BYDAY=MO,WE;COUNT=4;FREQ=WEEKLY")).toEqual({
			freq: "WEEKLY",
			interval: 1,
			byDay: [
				{ weekday: "MO", ordinal: null },
				{ weekday: "WE", ordinal: null },
			],
			bySetPos: [],
			until: null,
			count: 4,
		});
	});

	it("reads UNTIL as a date and BYSETPOS as integers", () => {
		const parts = parseRule(
			"FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1,1;UNTIL=20271231",
		);
		expect(parts.bySetPos).toEqual([-1, 1]);
		expect(parts.until?.toString()).toBe("2027-12-31");
		expect(parts.count).toBeNull();
	});

	it("reads negative and fifth ordinals", () => {
		expect(parseRule("FREQ=MONTHLY;BYDAY=-1FR,5MO").byDay).toEqual([
			{ weekday: "FR", ordinal: -1 },
			{ weekday: "MO", ordinal: 5 },
		]);
	});

	it("reads a monthly rule without BYDAY (the day of dtstart)", () => {
		expect(parseRule("FREQ=MONTHLY;COUNT=2").byDay).toEqual([]);
	});

	it.each([
		["", "malformed"],
		["FREQWEEKLY", "malformed"],
		["=WEEKLY", "malformed"],
		["FREQ=WEEKLY;", "malformed"],
		["freq=weekly", "unknown-part"],
		["FREQ=WEEKLY;WKST=SU", "unknown-part"],
		["FREQ=WEEKLY;BYMONTH=1", "unknown-part"],
		["FREQ=WEEKLY;EXDATE=20270104T183000", "unknown-part"],
		["FREQ=WEEKLY;FREQ=MONTHLY", "repeated-part"],
		["INTERVAL=2;BYDAY=MO", "missing-freq"],
		["FREQ=HOURLY", "invalid-freq"],
		["FREQ=", "invalid-freq"],
		["FREQ=WEEKLY;INTERVAL=0", "invalid-interval"],
		["FREQ=WEEKLY;INTERVAL=-2", "invalid-interval"],
		["FREQ=WEEKLY;INTERVAL=x", "invalid-interval"],
		["FREQ=WEEKLY;INTERVAL=", "invalid-interval"],
		["FREQ=WEEKLY;BYDAY=", "invalid-byday"],
		["FREQ=WEEKLY;BYDAY=MO,,TU", "invalid-byday"],
		["FREQ=WEEKLY;BYDAY=XX", "invalid-byday"],
		["FREQ=WEEKLY;BYDAY=2", "invalid-byday"],
		["FREQ=YEARLY;BYDAY=MO", "invalid-byday"],
		["FREQ=DAILY;BYDAY=1MO", "ordinal-not-monthly"],
		["FREQ=WEEKLY;BYDAY=+MO", "invalid-byday"],
		["FREQ=WEEKLY;BYDAY=MO,MO", "invalid-byday"],
		["FREQ=MONTHLY;BYDAY=2TU,2TU", "invalid-byday"],
		["FREQ=MONTHLY;BYDAY=0TU", "invalid-ordinal"],
		["FREQ=MONTHLY;BYDAY=6TU", "invalid-ordinal"],
		["FREQ=MONTHLY;BYDAY=-6FR", "invalid-ordinal"],
		["FREQ=WEEKLY;BYDAY=2MO", "ordinal-not-monthly"],
		["FREQ=WEEKLY;BYDAY=MO;BYSETPOS=", "invalid-bysetpos"],
		["FREQ=WEEKLY;BYDAY=MO;BYSETPOS=0", "invalid-bysetpos"],
		["FREQ=WEEKLY;BYDAY=MO;BYSETPOS=367", "invalid-bysetpos"],
		["FREQ=WEEKLY;BYDAY=MO;BYSETPOS=x", "invalid-bysetpos"],
		["FREQ=MONTHLY;BYSETPOS=-1", "bysetpos-without-byday"],
		["FREQ=WEEKLY;COUNT=2;UNTIL=20270101", "until-and-count"],
		["FREQ=WEEKLY;UNTIL=20270118T183000", "invalid-until"],
		["FREQ=WEEKLY;UNTIL=20270118T183000Z", "invalid-until"],
		["FREQ=WEEKLY;UNTIL=2027-01-18", "invalid-until"],
		["FREQ=WEEKLY;UNTIL=20271340", "invalid-until"],
		["FREQ=WEEKLY;COUNT=0", "invalid-count"],
		["FREQ=WEEKLY;COUNT=x", "invalid-count"],
		["FREQ=WEEKLY;COUNT=", "invalid-count"],
	])("rejects %j with %s", (rrule, code) => {
		expect(codeOf(() => parseRule(rrule))).toBe(code);
	});
});

describe("formatRule", () => {
	it("writes the canonical order and omits INTERVAL=1", () => {
		expect(formatRule(parseRule("BYDAY=MO;FREQ=WEEKLY"))).toBe(
			"FREQ=WEEKLY;BYDAY=MO",
		);
		expect(formatRule(parseRule("FREQ=WEEKLY;INTERVAL=1;BYDAY=MO"))).toBe(
			"FREQ=WEEKLY;BYDAY=MO",
		);
	});

	it("round-trips the four patterns", () => {
		for (const rrule of [
			"FREQ=WEEKLY;BYDAY=MO",
			"FREQ=MONTHLY;BYDAY=2TU",
			"FREQ=WEEKLY;INTERVAL=2;BYDAY=MO",
			"FREQ=WEEKLY;INTERVAL=2;BYDAY=FR",
			"FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;UNTIL=20271231",
			"FREQ=MONTHLY;BYDAY=-1FR;COUNT=3",
		]) {
			expect(formatRule(parseRule(rrule))).toBe(rrule);
		}
	});

	it("writes UNTIL as a date without separators", () => {
		const parts = parseRule("FREQ=WEEKLY;UNTIL=20270118");
		expect(formatRule(parts)).toBe("FREQ=WEEKLY;UNTIL=20270118");
	});

	it("refuses parts that the parser would refuse", () => {
		const base: RuleParts = {
			freq: "WEEKLY",
			interval: 1,
			byDay: [{ weekday: "MO", ordinal: null }],
			bySetPos: [],
			until: null,
			count: null,
		};
		expect(codeOf(() => formatRule({ ...base, interval: 0 }))).toBe(
			"invalid-interval",
		);
		expect(codeOf(() => formatRule({ ...base, count: 0 }))).toBe(
			"invalid-count",
		);
		expect(
			codeOf(() =>
				formatRule({
					...base,
					count: 2,
					until: Temporal.PlainDate.from("2027-01-01"),
				}),
			),
		).toBe("until-and-count");
		expect(
			codeOf(() => formatRule({ ...base, byDay: [], bySetPos: [1], count: 2 })),
		).toBe("bysetpos-without-byday");
	});
});

describe("parseRecurrence and encodeRecurrence", () => {
	it("reads the start and the exclusions", () => {
		const recurrence = parseRecurrence({
			rrule: "FREQ=WEEKLY;BYDAY=MO",
			dtstart: "2026-12-07T18:30:00",
			exdates: ["2026-12-14T18:30:00"],
		});
		expect(recurrence.dtstart.toString()).toBe("2026-12-07T18:30:00");
		expect(recurrence.exdates.map(String)).toEqual(["2026-12-14T18:30:00"]);
	});

	it("reads a stored rule without exclusions as none", () => {
		const recurrence = parseRecurrence({
			rrule: "FREQ=WEEKLY;BYDAY=MO",
			dtstart: "2026-12-07T18:30:00",
		});
		expect(recurrence.exdates).toEqual([]);
	});

	it("refuses a start that is not a date-time", () => {
		const rrule = "FREQ=WEEKLY;BYDAY=MO";
		expect(
			codeOf(() => parseRecurrence({ rrule, dtstart: "2026-12-07" })),
		).toBe("invalid-dtstart");
		expect(
			codeOf(() => parseRecurrence({ rrule, dtstart: "2026-13-07T18:30" })),
		).toBe("invalid-dtstart");
		expect(codeOf(() => parseRecurrence({ rrule, dtstart: "tomorrow" }))).toBe(
			"invalid-dtstart",
		);
	});

	it("refuses an exclusion that is malformed or at another time", () => {
		const rrule = "FREQ=WEEKLY;BYDAY=MO";
		const dtstart = "2026-12-07T18:30:00";
		expect(
			codeOf(() => parseRecurrence({ rrule, dtstart, exdates: ["x"] })),
		).toBe("invalid-exdate");
		expect(
			codeOf(() =>
				parseRecurrence({ rrule, dtstart, exdates: ["2026-12-14"] }),
			),
		).toBe("invalid-exdate");
		expect(
			codeOf(() =>
				parseRecurrence({
					rrule,
					dtstart,
					exdates: ["2026-12-14T09:00:00"],
				}),
			),
		).toBe("exdate-time");
	});

	it("passes a rule error on", () => {
		expect(
			codeOf(() =>
				parseRecurrence({
					rrule: "FREQ=HOURLY",
					dtstart: "2026-12-07T18:30:00",
				}),
			),
		).toBe("invalid-freq");
	});

	it("encodes the stored form, leaving out empty exclusions", () => {
		const recurrence = parseRecurrence({
			rrule: "FREQ=WEEKLY;BYDAY=MO",
			dtstart: "2026-12-07T18:30:00",
		});
		expect(encodeRecurrence(recurrence)).toEqual({
			rrule: "FREQ=WEEKLY;BYDAY=MO",
			dtstart: "2026-12-07T18:30:00",
		});
		const withExclusion = parseRecurrence({
			rrule: "FREQ=WEEKLY;BYDAY=MO",
			dtstart: "2026-12-07T18:30:00",
			exdates: ["2026-12-14T18:30:00"],
		});
		expect(encodeRecurrence(withExclusion)).toEqual({
			rrule: "FREQ=WEEKLY;BYDAY=MO",
			dtstart: "2026-12-07T18:30:00",
			exdates: ["2026-12-14T18:30:00"],
		});
	});
});

describe("occurrences of the four patterns", () => {
	it("every Monday", () => {
		expect(
			between(
				"FREQ=WEEKLY;BYDAY=MO",
				"2026-12-07T18:30:00",
				"2026-12-01",
				"2027-01-18",
			),
		).toEqual([
			"2026-12-07T18:30:00",
			"2026-12-14T18:30:00",
			"2026-12-21T18:30:00",
			"2026-12-28T18:30:00",
			"2027-01-04T18:30:00",
			"2027-01-11T18:30:00",
			"2027-01-18T18:30:00",
		]);
	});

	it("the second Tuesday of every month, without dtstart when it does not match", () => {
		// dtstart is a Friday, so the first occurrence is the second Tuesday of January.
		expect(
			between(
				"FREQ=MONTHLY;BYDAY=2TU",
				"2027-01-01T19:00:00",
				"2027-01-01",
				"2027-03-31",
			),
		).toEqual([
			"2027-01-12T19:00:00",
			"2027-02-09T19:00:00",
			"2027-03-09T19:00:00",
		]);
	});

	it("Monday in even weeks, counted from dtstart's week across the year boundary", () => {
		// 2026-12-21 is in ISO week 52; the next occurrences are 14 days apart, so the week after
		// the year boundary is ISO week 1, not skipped by ISO week-number parity.
		expect(
			between(
				"FREQ=WEEKLY;INTERVAL=2;BYDAY=MO",
				"2026-12-21T18:30:00",
				"2026-12-21",
				"2027-02-01",
			),
		).toEqual([
			"2026-12-21T18:30:00",
			"2027-01-04T18:30:00",
			"2027-01-18T18:30:00",
			"2027-02-01T18:30:00",
		]);
	});

	it("keeps the fortnight through ISO week 53 (2026 has 53 weeks)", () => {
		expect(
			between(
				"FREQ=WEEKLY;INTERVAL=2;BYDAY=MO",
				"2026-12-28T09:00:00",
				"2026-12-28",
				"2027-01-25",
			),
		).toEqual([
			"2026-12-28T09:00:00",
			"2027-01-11T09:00:00",
			"2027-01-25T09:00:00",
		]);
	});

	it("every other Friday", () => {
		expect(
			between(
				"FREQ=WEEKLY;INTERVAL=2;BYDAY=FR",
				"2027-01-01T12:00:00",
				"2027-01-01",
				"2027-02-28",
			),
		).toEqual([
			"2027-01-01T12:00:00",
			"2027-01-15T12:00:00",
			"2027-01-29T12:00:00",
			"2027-02-12T12:00:00",
			"2027-02-26T12:00:00",
		]);
	});

	it("every week across the ISO week 53 / week 1 boundary", () => {
		expect(
			between(
				"FREQ=WEEKLY;BYDAY=MO",
				"2026-12-21T10:00:00",
				"2026-12-21",
				"2027-01-11",
			),
		).toEqual([
			"2026-12-21T10:00:00",
			"2026-12-28T10:00:00",
			"2027-01-04T10:00:00",
			"2027-01-11T10:00:00",
		]);
	});
});

describe("month ends, ordinals and BYSETPOS", () => {
	it("the last Friday of every month", () => {
		expect(
			between(
				"FREQ=MONTHLY;BYDAY=-1FR",
				"2027-01-29T17:00:00",
				"2027-01-01",
				"2027-04-30",
			),
		).toEqual([
			"2027-01-29T17:00:00",
			"2027-02-26T17:00:00",
			"2027-03-26T17:00:00",
			"2027-04-30T17:00:00",
		]);
	});

	it("the fifth Monday skips months with only four", () => {
		expect(
			between(
				"FREQ=MONTHLY;BYDAY=5MO",
				"2027-01-01T08:00:00",
				"2027-01-01",
				"2027-06-30",
			),
		).toEqual(["2027-03-29T08:00:00", "2027-05-31T08:00:00"]);
	});

	it("the last weekday of every month, including month ends", () => {
		expect(
			firstOccurrences(
				parseRecurrence({
					rrule: "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1",
					dtstart: "2027-01-01T09:00:00",
				}),
				3,
			).map(String),
		).toEqual([
			"2027-01-29T09:00:00",
			"2027-02-26T09:00:00",
			"2027-03-31T09:00:00",
		]);
	});

	it("a monthly rule without BYDAY uses dtstart's day and skips short months", () => {
		expect(
			firstOccurrences(
				parseRecurrence({
					rrule: "FREQ=MONTHLY",
					dtstart: "2027-01-31T09:00:00",
				}),
				4,
			).map(String),
		).toEqual([
			"2027-01-31T09:00:00",
			"2027-03-31T09:00:00",
			"2027-05-31T09:00:00",
			"2027-07-31T09:00:00",
		]);
	});

	it("a weekly rule without BYDAY uses dtstart's weekday", () => {
		// 2027-01-06 is a Wednesday.
		expect(
			firstOccurrences(
				parseRecurrence({
					rrule: "FREQ=WEEKLY",
					dtstart: "2027-01-06T07:15:00",
				}),
				2,
			).map(String),
		).toEqual(["2027-01-06T07:15:00", "2027-01-13T07:15:00"]);
	});

	it("every second month, the first Monday", () => {
		expect(
			between(
				"FREQ=MONTHLY;INTERVAL=2;BYDAY=1MO",
				"2027-01-04T10:00:00",
				"2027-01-01",
				"2027-06-30",
			),
		).toEqual([
			"2027-01-04T10:00:00",
			"2027-03-01T10:00:00",
			"2027-05-03T10:00:00",
		]);
	});
});

describe("exclusions, COUNT and UNTIL", () => {
	it("leaves out an excluded occurrence", () => {
		expect(
			between(
				"FREQ=WEEKLY;BYDAY=MO",
				"2026-12-28T18:30:00",
				"2026-12-28",
				"2027-01-18",
				["2027-01-04T18:30:00"],
			),
		).toEqual([
			"2026-12-28T18:30:00",
			"2027-01-11T18:30:00",
			"2027-01-18T18:30:00",
		]);
	});

	it("an excluded occurrence still uses up COUNT", () => {
		expect(
			between(
				"FREQ=WEEKLY;BYDAY=MO;COUNT=5",
				"2026-12-28T18:30:00",
				"2026-12-01",
				"2030-01-01",
				["2027-01-04T18:30:00"],
			),
		).toEqual([
			"2026-12-28T18:30:00",
			"2027-01-11T18:30:00",
			"2027-01-18T18:30:00",
			"2027-01-25T18:30:00",
		]);
	});

	it("COUNT includes dtstart", () => {
		expect(
			between(
				"FREQ=WEEKLY;BYDAY=MO;COUNT=3",
				"2026-12-28T18:30:00",
				"2026-12-01",
				"2030-01-01",
			),
		).toEqual([
			"2026-12-28T18:30:00",
			"2027-01-04T18:30:00",
			"2027-01-11T18:30:00",
		]);
	});

	it("UNTIL as a date includes the whole of that day", () => {
		expect(
			between(
				"FREQ=WEEKLY;BYDAY=MO;UNTIL=20270104",
				"2026-12-28T18:30:00",
				"2026-12-01",
				"2030-01-01",
			),
		).toEqual(["2026-12-28T18:30:00", "2027-01-04T18:30:00"]);
	});

	it("UNTIL before dtstart leaves nothing", () => {
		expect(
			between(
				"FREQ=WEEKLY;BYDAY=MO;UNTIL=20261201",
				"2026-12-28T18:30:00",
				"2026-12-01",
				"2030-01-01",
			),
		).toEqual([]);
	});

	it("an exclusion that matches nothing changes nothing", () => {
		expect(
			between(
				"FREQ=WEEKLY;BYDAY=MO;COUNT=2",
				"2026-12-28T18:30:00",
				"2026-12-01",
				"2030-01-01",
				["2030-06-03T18:30:00"],
			),
		).toEqual(["2026-12-28T18:30:00", "2027-01-04T18:30:00"]);
	});
});

describe("occurrencesBetween and firstOccurrences", () => {
	const monday = parseRecurrence({
		rrule: "FREQ=WEEKLY;BYDAY=MO",
		dtstart: "2026-12-07T18:30:00",
	});

	it("includes both ends of the range by date", () => {
		expect(
			occurrencesBetween(
				monday,
				Temporal.PlainDate.from("2026-12-14"),
				Temporal.PlainDate.from("2026-12-21"),
			).map(String),
		).toEqual(["2026-12-14T18:30:00", "2026-12-21T18:30:00"]);
	});

	it("is empty for a range that ends before it starts", () => {
		expect(
			occurrencesBetween(
				monday,
				Temporal.PlainDate.from("2026-12-21"),
				Temporal.PlainDate.from("2026-12-14"),
			),
		).toEqual([]);
	});

	it("is empty for a range before the first occurrence", () => {
		expect(
			occurrencesBetween(
				monday,
				Temporal.PlainDate.from("2026-01-01"),
				Temporal.PlainDate.from("2026-02-01"),
			),
		).toEqual([]);
	});

	it("starts at a later range without listing the earlier occurrences", () => {
		expect(
			occurrencesBetween(
				monday,
				Temporal.PlainDate.from("2027-01-15"),
				Temporal.PlainDate.from("2027-01-18"),
			).map(String),
		).toEqual(["2027-01-18T18:30:00"]);
	});

	it("returns the first occurrences from dtstart", () => {
		expect(firstOccurrences(monday, 2).map(String)).toEqual([
			"2026-12-07T18:30:00",
			"2026-12-14T18:30:00",
		]);
	});

	it("returns nothing for a count of zero", () => {
		expect(firstOccurrences(monday, 0)).toEqual([]);
	});

	it("returns fewer when the rule ends", () => {
		const twice = parseRecurrence({
			rrule: "FREQ=WEEKLY;BYDAY=MO;COUNT=2",
			dtstart: "2026-12-07T18:30:00",
		});
		expect(firstOccurrences(twice, 5)).toHaveLength(2);
	});
});

describe("wall-clock values across DST changes (Europe/Berlin)", () => {
	it("keeps the time across the spring change", () => {
		// The clocks go forward on 2027-03-28.
		expect(
			firstOccurrences(
				parseRecurrence({
					rrule: "FREQ=WEEKLY;BYDAY=SU",
					dtstart: "2027-03-21T18:30:00",
				}),
				3,
			).map(String),
		).toEqual([
			"2027-03-21T18:30:00",
			"2027-03-28T18:30:00",
			"2027-04-04T18:30:00",
		]);
	});

	it("keeps the time across the autumn change", () => {
		// The clocks go back on 2027-10-31.
		expect(
			between(
				"FREQ=WEEKLY;BYDAY=SU",
				"2027-10-24T18:30:00",
				"2027-10-24",
				"2027-11-07",
			),
		).toEqual([
			"2027-10-24T18:30:00",
			"2027-10-31T18:30:00",
			"2027-11-07T18:30:00",
		]);
	});
});

describe("ensureTemporalGlobal", () => {
	it("gives a runtime without a Temporal global the accessor's Temporal", () => {
		const target: { Temporal?: unknown } = {};
		ensureTemporalGlobal(target);
		expect(target.Temporal).toBe(Temporal);
	});

	it("never replaces a native Temporal", () => {
		const native = { native: true };
		const target: { Temporal?: unknown } = { Temporal: native };
		ensureTemporalGlobal(target);
		expect(target.Temporal).toBe(native);
	});
});

describe("daily and yearly rules", () => {
	const first = (rrule: string, dtstart: string, count = 3) =>
		firstOccurrences(parseRecurrence({ rrule, dtstart }), count).map(String);

	it("repeats every few days, also on some weekdays only", () => {
		expect(first("FREQ=DAILY;INTERVAL=10", "2027-01-25T09:00")).toEqual([
			"2027-01-25T09:00:00",
			"2027-02-04T09:00:00",
			"2027-02-14T09:00:00",
		]);
		expect(first("FREQ=DAILY;BYDAY=MO,FR", "2027-01-04T09:00")).toEqual([
			"2027-01-04T09:00:00",
			"2027-01-08T09:00:00",
			"2027-01-11T09:00:00",
		]);
	});

	it("repeats on the same day each year, on February 29 only where there is one", () => {
		expect(first("FREQ=YEARLY", "2027-05-01T00:00")).toEqual([
			"2027-05-01T00:00:00",
			"2028-05-01T00:00:00",
			"2029-05-01T00:00:00",
		]);
		expect(first("FREQ=YEARLY", "2028-02-29T00:00", 2)).toEqual([
			"2028-02-29T00:00:00",
			"2032-02-29T00:00:00",
		]);
	});

	it("starts at the first date the rule gives when the start is not one", () => {
		expect(first("FREQ=WEEKLY;BYDAY=TU", "2027-01-04T18:00", 1)).toEqual([
			"2027-01-05T18:00:00",
		]);
	});
});

describe("nextOccurrences", () => {
	const weekly = parseRecurrence({
		rrule: "FREQ=WEEKLY;BYDAY=MO;COUNT=4",
		dtstart: "2027-01-04T18:30",
		exdates: ["2027-01-18T18:30"],
	});
	const next = (from: string, count: number) =>
		nextOccurrences(weekly, Temporal.PlainDate.from(from), count).map(String);

	it("starts at a day, which counts, and leaves out what is excluded", () => {
		expect(next("2027-01-11", 2)).toEqual([
			"2027-01-11T18:30:00",
			"2027-01-25T18:30:00",
		]);
		expect(next("2027-01-12", 1)).toEqual(["2027-01-25T18:30:00"]);
	});

	it("answers fewer when the rule ends, and none for no count", () => {
		expect(next("2027-01-12", 9)).toHaveLength(1);
		expect(next("2027-01-26", 9)).toEqual([]);
		expect(next("2027-01-01", 0)).toEqual([]);
	});

	it("reaches a hundred years of days", () => {
		const daily = parseRecurrence({
			rrule: "FREQ=DAILY",
			dtstart: "2027-01-04T18:30",
		});
		expect(
			nextOccurrences(daily, Temporal.PlainDate.from("2127-01-04"), 1).map(
				String,
			),
		).toEqual(["2127-01-04T18:30:00"]);
	});
});
