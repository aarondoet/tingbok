import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import { cancelledEvent, changedEvent, scopeOf, selected } from "./change.ts";
import { payloadOf } from "./payload.ts";

const time = (text: string) => Temporal.PlainDateTime.from(text);
const day = (text: string) => Temporal.PlainDate.from(text);
const WEEKLY = "FREQ=WEEKLY;BYDAY=MO";

const single = payloadOf({
	title: "Lunch",
	start: time("2027-01-04T12:00"),
	end: time("2027-01-04T13:00"),
	location: "Canteen",
	reminders: [{ minutesBefore: 10 }],
});
const series = payloadOf({
	title: "Practice",
	start: time("2027-01-04T18:00"),
	end: time("2027-01-04T20:00"),
	recurrence: {
		rule: `${WEEKLY};COUNT=4`,
		exceptions: [{ at: time("2027-01-25T18:00") }],
	},
});
const SECOND = "2027-01-11T18:00:00";

describe("scopeOf", () => {
	it("takes an event that does not repeat as a whole", () => {
		expect(scopeOf(single, { scope: "this" })).toEqual({ scope: "all" });
	});

	it("refuses a date that is missing, unknown or left out", () => {
		for (const at of [
			undefined,
			"2027-01-12T18:00:00",
			"2027-01-25T18:00:00",
		]) {
			expect(() => scopeOf(series, { scope: "this", at })).toThrow();
		}
	});
});

describe("selected", () => {
	it("gives the event, a date, or the rest of a series", () => {
		expect(selected(series, { scope: "all" })).toBe(series);
		expect(selected(series, { scope: "this", at: SECOND })).toMatchObject({
			start: SECOND,
			end: "2027-01-11T20:00:00",
		});
		expect(selected(series, { scope: "following", at: SECOND })).toMatchObject({
			start: SECOND,
			recurrence: { rule: `${WEEKLY};COUNT=3` },
		});
	});
});

describe("changedEvent", () => {
	const all = { scope: "all" } as const;

	it("leaves what is not given, removes what is undefined, and keeps the length", () => {
		expect(
			changedEvent(single, all, {
				start: time("2027-01-05T12:30"),
				location: undefined,
			}),
		).toEqual({
			event: {
				title: "Lunch",
				start: "2027-01-05T12:30:00",
				end: "2027-01-05T13:30:00",
				allDay: false,
				status: "confirmed",
				reminders: [10],
			},
		});
		expect(changedEvent(single, all, { title: "Dinner" }).event).toEqual({
			...single,
			title: "Dinner",
		});
		expect(
			changedEvent(single, all, { end: undefined }).event.end,
		).toBeUndefined();
	});

	it("turns times into days, without the old end", () => {
		expect(
			changedEvent(single, all, { start: day("2027-01-05") }).event,
		).toMatchObject({ start: "2027-01-05", allDay: true });
		expect(
			changedEvent(single, all, { start: day("2027-01-05") }).event.end,
		).toBeUndefined();
	});

	it("makes a series of an event and an event of a series", () => {
		expect(
			changedEvent(single, all, { recurrence: { rule: WEEKLY } }).event
				.recurrence,
		).toEqual({ rule: WEEKLY, exceptions: [] });
		expect(
			changedEvent(series, all, { recurrence: undefined }).event.recurrence,
		).toBeUndefined();
	});

	it("keeps the dates that differ, unless the change names them", () => {
		expect(
			changedEvent(series, all, { title: "Rehearsal" }).event,
		).toMatchObject({
			title: "Rehearsal",
			recurrence: { exceptions: [{ at: "2027-01-25T18:00:00" }] },
		});
		expect(
			changedEvent(series, all, {
				recurrence: { rule: WEEKLY, exceptions: [] },
			}).event.recurrence,
		).toEqual({ rule: WEEKLY, exceptions: [] });
	});

	it("changes one date, which has no repeat and no attendees of its own", () => {
		const selection = { scope: "this", at: SECOND } as const;
		expect(
			changedEvent(series, selection, { title: "Concert" }).event.recurrence!
				.exceptions,
		).toMatchObject([
			{ at: SECOND, event: { title: "Concert", start: SECOND } },
			{ at: "2027-01-25T18:00:00" },
		]);
		for (const change of [{ recurrence: undefined }, { attendees: [] }]) {
			expect(() => changedEvent(series, selection, change)).toThrow(RangeError);
		}
	});

	it("splits a series at a date, and changes it as a whole from its first one", () => {
		const { kept, event } = changedEvent(
			series,
			{ scope: "following", at: SECOND },
			{ start: time("2027-01-11T19:00") },
		);
		expect(kept!.recurrence!.rule).toBe(`${WEEKLY};UNTIL=20270110`);
		expect(event).toMatchObject({
			start: "2027-01-11T19:00:00",
			end: "2027-01-11T21:00:00",
			recurrence: {
				rule: `${WEEKLY};COUNT=3`,
				exceptions: [{ at: "2027-01-25T19:00:00" }],
			},
		});
		expect(
			changedEvent(
				series,
				{ scope: "following", at: series.start },
				{ title: "Rehearsal" },
			),
		).toEqual({ event: { ...series, title: "Rehearsal" } });
	});
});

describe("cancelledEvent", () => {
	it("leaves nothing of a whole event, of a series from its first date, and of its last date", () => {
		expect(cancelledEvent(single, { scope: "all" })).toBeUndefined();
		expect(
			cancelledEvent(series, { scope: "following", at: series.start }),
		).toBeUndefined();
		const last = payloadOf({
			title: "Once",
			start: time("2027-01-04T18:00"),
			recurrence: { rule: `${WEEKLY};COUNT=1` },
		});
		expect(
			cancelledEvent(last, { scope: "this", at: last.start }),
		).toBeUndefined();
	});

	it("leaves the other dates of a series", () => {
		expect(
			cancelledEvent(series, { scope: "this", at: SECOND })!.recurrence!
				.exceptions,
		).toEqual([{ at: SECOND }, { at: "2027-01-25T18:00:00" }]);
		expect(
			cancelledEvent(series, { scope: "following", at: SECOND })!.recurrence!
				.rule,
		).toBe(`${WEEKLY};UNTIL=20270110`);
	});
});
