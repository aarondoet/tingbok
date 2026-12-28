import { RecurrenceError } from "@tingbok/plugin-sdk/recurrence";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import {
	type StoredDetails,
	type StoredException,
	type StoredPayload,
	without,
} from "./payload.ts";
import {
	carryOver,
	continueAt,
	dateOf,
	endBefore,
	endOf,
	isEmpty,
	lastEndOf,
	movedTo,
	patternOf,
	reaches,
	seriesOf,
	upcomingDates,
	withDate,
} from "./series.ts";

const ZONE = "Europe/Berlin";

const details = (rest: Partial<StoredDetails> = {}): StoredDetails => ({
	title: "Practice",
	// A Monday.
	start: "2027-01-04T18:00:00",
	end: "2027-01-04T20:00:00",
	allDay: false,
	status: "confirmed",
	...rest,
});
const days = (rest: Partial<StoredDetails> = {}): StoredDetails => ({
	title: "Camp",
	start: "2027-07-01",
	end: "2027-07-03",
	allDay: true,
	status: "confirmed",
	...rest,
});
const series = (
	rule: string,
	{
		exceptions = [],
		...rest
	}: Partial<StoredDetails> & { exceptions?: StoredException[] } = {},
): StoredPayload => seriesOf(details(rest), { rule, exceptions });

const WEEKLY = "FREQ=WEEKLY;BYDAY=MO";
const instant = (text: string) => Temporal.Instant.from(text);
const startsOf = (payload: StoredPayload, now: string, limit = 3) =>
	upcomingDates(payload, ZONE, instant(now), limit).map(
		({ event }) => event.start,
	);

describe("seriesOf", () => {
	it("starts at the first date the rule gives, with the same length", () => {
		// From Wednesday on, every Monday.
		const payload = seriesOf(
			details({ start: "2027-01-06T18:00:00", end: "2027-01-06T20:30:00" }),
			{ rule: WEEKLY, exceptions: [] },
		);
		expect(payload).toMatchObject({
			start: "2027-01-11T18:00:00",
			end: "2027-01-11T20:30:00",
			recurrence: { rule: WEEKLY, exceptions: [] },
		});
	});

	it("keeps the exceptions of its dates by their time, and drops those for other times or that say nothing else", () => {
		const moved = details({
			start: "2027-01-19T18:00:00",
			end: "2027-01-19T20:00:00",
		});
		const same = details({
			start: "2027-01-11T18:00:00",
			end: "2027-01-11T20:00:00",
		});
		expect(
			series(WEEKLY, {
				exceptions: [
					{ at: "2027-01-25T18:00:00" },
					{ at: "2027-01-18T18:00:00", event: moved },
					{ at: "2027-01-11T18:00:00", event: same },
					{ at: "2027-01-12T18:00:00" },
				],
			}).recurrence!.exceptions,
		).toEqual([
			{ at: "2027-01-18T18:00:00", event: moved },
			{ at: "2027-01-25T18:00:00" },
		]);
	});

	it("ignores an exception beyond the longest series", () => {
		expect(
			series("FREQ=YEARLY", { exceptions: [{ at: "2199-01-04T18:00:00" }] })
				.recurrence!.exceptions,
		).toEqual([]);
	});

	it.each([
		["FREQ=DAILY;COUNT=2001", "at most 2000 dates"],
		["FREQ=YEARLY;UNTIL=21280101", "within 100 years"],
		["FREQ=WEEKLY;BYDAY=TU;UNTIL=20270104", "gives no date"],
	])("refuses the rule %s", (rule, message) => {
		expect(() => series(rule)).toThrow(message);
	});

	it("refuses too many exceptions, a rule nobody understands, and days among times", () => {
		expect(() =>
			series(WEEKLY, {
				exceptions: Array.from({ length: 1001 }, () => ({ at: "x" })),
			}),
		).toThrow("At most 1000 dates");
		expect(() => series("FREQ=SECONDLY")).toThrow(RecurrenceError);
		expect(() =>
			series(WEEKLY, {
				exceptions: [{ at: "2027-01-11T18:00:00", event: days() }],
			}),
		).toThrow("all days or all times");
	});
});

describe("movedTo", () => {
	it("keeps the length of days and of times, and an open end", () => {
		expect(movedTo(days(), "2027-08-30")).toMatchObject({
			start: "2027-08-30",
			end: "2027-09-01",
		});
		expect(movedTo(details(), "2027-01-04T23:00:00")).toMatchObject({
			end: "2027-01-05T01:00:00",
		});
		const open = without(details(), "end");
		expect(movedTo(open, "2027-01-05T18:00:00")).toEqual({
			...open,
			start: "2027-01-05T18:00:00",
		});
	});
});

describe("upcomingDates", () => {
	it("gives a single event until it is over", () => {
		expect(
			upcomingDates(details(), ZONE, instant("2027-01-04T18:59:59Z"), 3),
		).toEqual([{ event: details() }]);
		expect(
			upcomingDates(details(), ZONE, instant("2027-01-04T19:00:00Z"), 3),
		).toEqual([]);
	});

	it("gives the next dates of a series at the same time of day across the change of the clocks", () => {
		const payload = series(WEEKLY);
		expect(startsOf(payload, "2027-03-22T12:00:00Z")).toEqual([
			"2027-03-22T18:00:00",
			"2027-03-29T18:00:00",
			"2027-04-05T18:00:00",
		]);
		// Summer time: 20:00 is 18:00 UTC, one hour earlier than in winter.
		expect(startsOf(payload, "2027-03-29T17:59:00Z", 1)).toEqual([
			"2027-03-29T18:00:00",
		]);
		expect(startsOf(payload, "2027-03-29T18:00:00Z", 1)).toEqual([
			"2027-04-05T18:00:00",
		]);
	});

	it("leaves out what does not take place, and sorts a moved date where it is now", () => {
		const payload = series(WEEKLY, {
			exceptions: [
				{ at: "2027-01-04T18:00:00" },
				{
					at: "2027-01-11T18:00:00",
					event: details({ start: "2027-01-20T18:00:00", end: undefined! }),
				},
				{
					at: "2027-01-25T18:00:00",
					event: details({
						start: "2027-01-25T18:00:00",
						status: "cancelled",
					}),
				},
			],
		});
		expect(startsOf(payload, "2027-01-01T00:00:00Z", 4)).toEqual([
			"2027-01-18T18:00:00",
			"2027-01-20T18:00:00",
			"2027-02-01T18:00:00",
			"2027-02-08T18:00:00",
		]);
	});

	it("still has a date of several days while it goes on", () => {
		const payload = seriesOf(days(), { rule: "FREQ=YEARLY", exceptions: [] });
		expect(startsOf(payload, "2028-07-03T20:00:00Z", 2)).toEqual([
			"2028-07-01",
			"2029-07-01",
		]);
	});
});

describe("the end of an event", () => {
	it("is the end of its last day or its end time", () => {
		expect(endOf(days(), ZONE)).toEqual(instant("2027-07-03T22:00:00Z"));
		expect(endOf(details(), ZONE)).toEqual(instant("2027-01-04T19:00:00Z"));
		expect(lastEndOf(details(), ZONE)).toEqual(instant("2027-01-04T19:00:00Z"));
	});

	it("of a series is that of its last date, also one that was moved further, and nothing without an end", () => {
		expect(lastEndOf(series(WEEKLY), ZONE)).toBeUndefined();
		expect(lastEndOf(series(`${WEEKLY};COUNT=3`), ZONE)).toEqual(
			instant("2027-01-18T19:00:00Z"),
		);
		const until = `${WEEKLY};UNTIL=20270125`;
		expect(lastEndOf(series(until), ZONE)).toEqual(
			instant("2027-01-25T19:00:00Z"),
		);
		expect(
			lastEndOf(
				series(until, {
					exceptions: [
						{ at: "2027-01-04T18:00:00" },
						{
							at: "2027-01-11T18:00:00",
							event: details({
								start: "2027-02-02T18:00:00",
								end: "2027-02-02T19:00:00",
							}),
						},
						{
							at: "2027-01-18T18:00:00",
							event: details({
								start: "2027-01-18T10:00:00",
								end: "2027-01-18T11:00:00",
							}),
						},
					],
				}),
				ZONE,
			),
		).toEqual(instant("2027-02-02T18:00:00Z"));
	});

	it("says whether an event reaches a day", () => {
		expect(reaches(details(), "2027-01-04")).toBe(true);
		expect(reaches(details(), "2027-01-05")).toBe(false);
		expect(reaches(series(WEEKLY), "2099-01-01")).toBe(true);
		expect(reaches(series(`${WEEKLY};COUNT=2`), "2027-01-11")).toBe(true);
		expect(reaches(series(`${WEEKLY};COUNT=2`), "2027-01-12")).toBe(false);
	});
});

describe("dates of a series", () => {
	const moved = details({
		start: "2027-01-12T18:00:00",
		end: "2027-01-12T20:00:00",
	});
	const payload = series(`${WEEKLY};COUNT=4`, {
		exceptions: [
			{ at: "2027-01-11T18:00:00", event: moved },
			{ at: "2027-01-18T18:00:00" },
		],
	});

	it("says what a date says, and nothing for a time that is none", () => {
		expect(dateOf(payload, "2027-01-25T18:00:00")).toEqual(
			details({ start: "2027-01-25T18:00:00", end: "2027-01-25T20:00:00" }),
		);
		expect(dateOf(payload, "2027-01-11T18:00:00")).toEqual(moved);
		for (const at of [
			"2027-01-18T18:00:00",
			"2027-01-12T18:00:00",
			"2027-02-01T18:00:00",
			"2027-01-25",
		]) {
			expect(dateOf(payload, at)).toBeUndefined();
		}
		expect(dateOf(details(), "2027-01-04T18:00:00")).toBeUndefined();
	});

	it("changes one date and leaves the others", () => {
		const renamed = details({
			title: "Concert",
			start: "2027-01-25T18:00:00",
			end: "2027-01-25T20:00:00",
		});
		expect(
			withDate(payload, "2027-01-25T18:00:00", renamed).recurrence!.exceptions,
		).toEqual([
			...payload.recurrence!.exceptions,
			{ at: "2027-01-25T18:00:00", event: renamed },
		]);
		expect(
			withDate(payload, "2027-01-11T18:00:00", undefined).recurrence!
				.exceptions,
		).toEqual([{ at: "2027-01-11T18:00:00" }, { at: "2027-01-18T18:00:00" }]);
	});

	it("is empty once every date is left out", () => {
		let left = series(`${WEEKLY};COUNT=2`);
		expect(isEmpty(left)).toBe(false);
		left = withDate(left, "2027-01-04T18:00:00", undefined);
		expect(isEmpty(left)).toBe(false);
		left = withDate(left, "2027-01-11T18:00:00", undefined);
		expect(isEmpty(left)).toBe(true);
		expect(isEmpty(series(WEEKLY))).toBe(false);
		expect(isEmpty(details())).toBe(false);
	});

	it("splits a series at a date, with the exceptions on their side", () => {
		const at = "2027-01-18T18:00:00";
		expect(endBefore(payload, at)).toEqual({
			...details(),
			recurrence: {
				rule: `${WEEKLY};UNTIL=20270117`,
				exceptions: [{ at: "2027-01-11T18:00:00", event: moved }],
			},
		});
		expect(continueAt(payload, "2027-01-11T18:00:00")).toEqual({
			...details({ start: "2027-01-11T18:00:00", end: "2027-01-11T20:00:00" }),
			recurrence: {
				rule: `${WEEKLY};COUNT=3`,
				exceptions: payload.recurrence!.exceptions,
			},
		});
		expect(continueAt(series(WEEKLY), at).recurrence).toEqual({
			rule: WEEKLY,
			exceptions: [],
		});
		expect(endBefore(payload, payload.start)).toBeUndefined();
	});

	it("has a pattern without its end", () => {
		expect(patternOf(payload)).toBe(WEEKLY);
		expect(patternOf(details())).toBeUndefined();
	});
});

describe("carryOver", () => {
	const at = "2027-01-11T18:00:00";
	const byRule = details({ start: at, end: "2027-01-11T20:00:00" });

	it("moves the names of the dates along, and keeps only what differed", () => {
		const before = series(WEEKLY, {
			location: "Hall",
			description: "Bring notes",
			exceptions: [
				{
					at,
					event: { ...byRule, title: "Concert", location: "Hall" },
				},
				{ at: "2027-01-18T18:00:00" },
			],
		});
		// Every Tuesday at 19:00, in another room and with another title.
		const after = seriesOf(
			details({
				title: "Rehearsal",
				start: "2027-01-05T19:00:00",
				end: "2027-01-05T20:00:00",
				location: "Studio",
				description: "Bring notes",
			}),
			{ rule: "FREQ=WEEKLY;BYDAY=TU", exceptions: [] },
		);
		expect(carryOver(before, after).recurrence!.exceptions).toEqual([
			{
				at: "2027-01-12T19:00:00",
				event: {
					title: "Concert",
					start: "2027-01-12T19:00:00",
					end: "2027-01-12T20:00:00",
					allDay: false,
					status: "confirmed",
					// The changed date had no description, unlike the others.
					location: "Studio",
				},
			},
			{ at: "2027-01-19T19:00:00" },
		]);
	});

	it("keeps the own time of a date that was moved, unless times became days", () => {
		const moved = { ...byRule, start: "2027-01-12T09:00:00" };
		const open: StoredDetails = { ...moved };
		delete open.end;
		const renamed = (event: StoredDetails) =>
			carryOver(
				series(WEEKLY, { exceptions: [{ at, event }] }),
				series(WEEKLY, { title: "Rehearsal" }),
			).recurrence!.exceptions;
		expect(renamed(moved)).toEqual([
			{ at, event: { ...moved, title: "Rehearsal" } },
		]);
		expect(renamed(open)).toEqual([
			{ at, event: { ...open, title: "Rehearsal" } },
		]);
		const allDay = seriesOf(days({ start: "2027-01-04", end: undefined! }), {
			rule: WEEKLY,
			exceptions: [],
		});
		expect(
			carryOver(
				series(WEEKLY, {
					exceptions: [{ at, event: { ...moved, title: "Concert" } }],
				}),
				allDay,
			).recurrence!.exceptions,
		).toMatchObject([
			{ at: "2027-01-11", event: { title: "Concert", start: "2027-01-11" } },
		]);
	});

	it("has nothing to carry from or to a single event", () => {
		expect(carryOver(details(), series(WEEKLY))).toEqual(series(WEEKLY));
		expect(carryOver(series(WEEKLY), details())).toEqual(details());
	});
});
