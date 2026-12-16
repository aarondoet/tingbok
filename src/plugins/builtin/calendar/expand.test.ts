import { describe, expect, it } from "vitest";
import { knownZone, occurrencesOf, parseObject, rangeOf } from "./expand.ts";

const calendarText = (...events: string[]) =>
	[
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//test//EN",
		...events.flatMap((event) => [
			"BEGIN:VEVENT",
			...event.split("\n"),
			"END:VEVENT",
		]),
		"END:VCALENDAR",
	].join("\r\n");

describe("parseObject", () => {
	it("reads a timed event with its zone, its status and its location", () => {
		const [event] = parseObject(
			calendarText(
				[
					"UID:a@x",
					"DTSTART;TZID=Europe/Berlin:20261212T180000",
					"DTEND;TZID=Europe/Berlin:20261212T190000",
					"SUMMARY:Board",
					"LOCATION:Room 2",
					"STATUS:TENTATIVE",
				].join("\n"),
			),
		);
		expect(event).toEqual({
			uid: "a@x",
			recurrenceKey: "",
			summary: "Board",
			location: "Room 2",
			status: "tentative",
			allDay: false,
			startWall: "2026-12-12T18:00:00",
			endWall: "2026-12-12T19:00:00",
			tzid: "Europe/Berlin",
			recurs: false,
		});
	});

	it("reads a UTC time as zone UTC and an unknown status as confirmed", () => {
		const [event] = parseObject(
			calendarText("UID:u\nDTSTART:20261212T180000Z\nSUMMARY:x\nSTATUS:BOGUS"),
		);
		expect(event?.tzid).toBe("UTC");
		expect(event?.status).toBe("confirmed");
		expect(event?.endWall).toBeUndefined();
		expect(event?.location).toBeUndefined();
	});

	it("moves an all-day end back to the last day it covers (DTEND is exclusive)", () => {
		const [event] = parseObject(
			calendarText(
				"UID:d\nDTSTART;VALUE=DATE:20261214\nDTEND;VALUE=DATE:20261216\nSUMMARY:Retreat",
			),
		);
		expect(event).toMatchObject({
			allDay: true,
			startWall: "2026-12-14",
			endWall: "2026-12-15",
		});
	});

	it("reads a floating start and takes no zone", () => {
		const [event] = parseObject(
			calendarText("UID:f\nDTSTART:20261212T180000\nSUMMARY:x"),
		);
		expect(event?.tzid).toBeUndefined();
		expect(event?.startWall).toBe("2026-12-12T18:00:00");
	});

	it("keeps a recurrence override after the master, with its own key", () => {
		const events = parseObject(
			calendarText(
				"UID:r\nRECURRENCE-ID;TZID=Europe/Berlin:20261219T090000\nDTSTART;TZID=Europe/Berlin:20261219T100000\nSUMMARY:moved",
				"UID:r\nDTSTART;TZID=Europe/Berlin:20261212T090000\nRRULE:FREQ=WEEKLY;COUNT=3\nSUMMARY:weekly",
			),
		);
		expect(events.map((event) => event.recurrenceKey)).toEqual([
			"",
			"2026-12-19T09:00:00",
		]);
		expect(events[0]?.recurs).toBe(true);
	});

	it("refuses an event without a start", () => {
		expect(() => parseObject(calendarText("UID:n\nSUMMARY:x"))).toThrow(
			RangeError,
		);
	});
});

describe("occurrencesOf", () => {
	it("expands a weekly rule to the bound and leaves out an EXDATE", () => {
		const text = calendarText(
			[
				"UID:w",
				"DTSTART;TZID=Europe/Berlin:20261212T090000",
				"DTEND;TZID=Europe/Berlin:20261212T100000",
				"RRULE:FREQ=WEEKLY;COUNT=4",
				"EXDATE;TZID=Europe/Berlin:20261219T090000",
				"SUMMARY:Weekly",
			].join("\n"),
		);
		const [master] = parseObject(text);
		const occurrences = occurrencesOf(text, master!, "2026-12-26");
		expect(occurrences).toEqual([
			{ startWall: "2026-12-12T09:00:00", endWall: "2026-12-12T10:00:00" },
			{ startWall: "2026-12-26T09:00:00", endWall: "2026-12-26T10:00:00" },
		]);
	});

	it("returns the event itself when it does not recur or is an override", () => {
		const text = calendarText(
			"UID:s\nDTSTART;TZID=Europe/Berlin:20261212T090000\nSUMMARY:once",
		);
		const [single] = parseObject(text);
		expect(occurrencesOf(text, single!, "2030-01-01")).toEqual([
			{ startWall: "2026-12-12T09:00:00" },
		]);
		const overrideText = calendarText(
			"UID:o\nRECURRENCE-ID;TZID=Europe/Berlin:20261219T090000\nDTSTART;TZID=Europe/Berlin:20261219T110000\nSUMMARY:moved",
		);
		const [override] = parseObject(overrideText);
		expect(occurrencesOf(overrideText, override!, "2030-01-01")).toHaveLength(
			1,
		);
	});

	it("expands a daily all-day rule by day", () => {
		const text = calendarText(
			"UID:ad\nDTSTART;VALUE=DATE:20261212\nDTEND;VALUE=DATE:20261213\nRRULE:FREQ=DAILY;COUNT=2\nSUMMARY:Day",
		);
		const [master] = parseObject(text);
		expect(occurrencesOf(text, master!, "2026-12-31")).toEqual([
			{ startWall: "2026-12-12", endWall: "2026-12-12" },
			{ startWall: "2026-12-13", endWall: "2026-12-13" },
		]);
	});

	it("keeps the wall-clock time across the spring DST change", () => {
		const text = calendarText(
			"UID:dst\nDTSTART;TZID=Europe/Berlin:20270315T090000\nRRULE:FREQ=WEEKLY;COUNT=3\nSUMMARY:Standup",
		);
		const [master] = parseObject(text);
		const occurrences = occurrencesOf(text, master!, "2027-12-31");
		expect(occurrences.map((item) => item.startWall)).toEqual([
			"2027-03-15T09:00:00",
			"2027-03-22T09:00:00",
			"2027-03-29T09:00:00",
		]);
		const before = rangeOf(occurrences[1]!, master!, "UTC");
		const after = rangeOf(occurrences[2]!, master!, "UTC");
		// The Berlin offset is +1 before the last Sunday of March 2027 and +2 after it.
		expect(before.start.toString()).toBe("2027-03-22T08:00:00Z");
		expect(after.start.toString()).toBe("2027-03-29T07:00:00Z");
	});

	it("stops at the bound and at the occurrence limit", () => {
		const text = calendarText(
			"UID:inf\nDTSTART;TZID=Europe/Berlin:20261212T090000\nRRULE:FREQ=DAILY\nSUMMARY:x",
		);
		const [master] = parseObject(text);
		expect(occurrencesOf(text, master!, "2026-12-13")).toHaveLength(2);
		expect(occurrencesOf(text, master!, "2100-01-01")).toHaveLength(2000);
	});
});

describe("rangeOf", () => {
	it("uses the fallback zone for a floating time and the event's zone otherwise", () => {
		const floating = rangeOf(
			{ startWall: "2026-12-12T18:00:00" },
			{ allDay: false },
			"Europe/Berlin",
		);
		expect(floating.start.toString()).toBe("2026-12-12T17:00:00Z");
		expect(floating.end).toEqual(floating.start);
		const zoned = rangeOf(
			{ startWall: "2026-12-12T18:00:00", endWall: "2026-12-12T19:30:00" },
			{ allDay: false, tzid: "UTC" },
			"Europe/Berlin",
		);
		expect(zoned.start.toString()).toBe("2026-12-12T18:00:00Z");
		expect(zoned.end.toString()).toBe("2026-12-12T19:30:00Z");
	});

	it("covers whole days for an all-day event, from its first day to the end of its last", () => {
		const range = rangeOf(
			{ startWall: "2026-12-14", endWall: "2026-12-15" },
			{ allDay: true },
			"Europe/Berlin",
		);
		expect(range.start.toString()).toBe("2026-12-13T23:00:00Z");
		expect(range.end.toString()).toBe("2026-12-15T23:00:00Z");
	});

	it("falls back when a zone name is unknown", () => {
		expect(knownZone("Mars/Olympus", "Europe/Berlin")).toBe("Europe/Berlin");
		expect(knownZone("Europe/Berlin", "UTC")).toBe("Europe/Berlin");
	});
});

describe("parseObject, the less usual cases", () => {
	it("reads a cancelled event as cancelled, and names an event with no UID or summary empty", () => {
		const [event] = parseObject(
			calendarText("DTSTART:20261212T180000Z\nSTATUS:CANCELLED"),
		);
		expect(event).toMatchObject({ status: "cancelled", uid: "", summary: "" });
	});

	it("gives no occurrences for a rule whose object holds only an override", () => {
		const overrideOnly = calendarText(
			"UID:o\nRECURRENCE-ID;TZID=Europe/Berlin:20261219T090000\nDTSTART;TZID=Europe/Berlin:20261219T110000\nRRULE:FREQ=DAILY\nSUMMARY:x",
		);
		const event = {
			uid: "o",
			recurrenceKey: "",
			summary: "x",
			status: "confirmed" as const,
			allDay: false,
			startWall: "2026-12-19T11:00:00",
			recurs: true,
		};
		expect(occurrencesOf(overrideOnly, event, "2030-01-01")).toEqual([]);
	});
});
