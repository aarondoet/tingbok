import ICAL from "ical.js";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import { buildICS, buildIcs, type IcsEvent } from "./ics.ts";
import { instantOf, wallClockOf, wallClockText } from "./values.ts";

const STAMP = Temporal.Instant.from("2026-12-01T10:00:00Z");

function event(overrides: Partial<IcsEvent> = {}): IcsEvent {
	return {
		uid: "u-1@example.org",
		stamp: STAMP,
		title: "Board meeting",
		start: Temporal.PlainDateTime.from("2026-12-12T18:00:00"),
		end: Temporal.PlainDateTime.from("2026-12-12T19:30:00"),
		status: "CONFIRMED",
		...overrides,
	};
}

/** The start of an event as the iCalendar text writes it (`20261212T170000Z`). */
function startOf(component: ICAL.Component): string {
	return (
		component.getFirstPropertyValue("dtstart") as ICAL.Time
	).toICALString();
}

function parsedEvent(text: string): ICAL.Component {
	const root = new ICAL.Component(ICAL.parse(text));
	return root.getFirstSubcomponent("vevent") as ICAL.Component;
}

describe("values", () => {
	it("round-trips wall-clock text for dates and date-times", () => {
		const date = Temporal.PlainDate.from("2026-12-12");
		const time = Temporal.PlainDateTime.from("2026-12-12T18:00:00");
		expect(wallClockText(date)).toBe("2026-12-12");
		expect(wallClockText(time)).toBe("2026-12-12T18:00:00");
		expect(wallClockOf("2026-12-12")).toEqual(date);
		expect(wallClockOf("2026-12-12T18:00:00")).toEqual(time);
	});

	it("derives the UTC instant in the zone, including summer time", () => {
		const winter = Temporal.PlainDateTime.from("2026-12-12T18:00:00");
		const summer = Temporal.PlainDateTime.from("2026-07-12T18:00:00");
		expect(instantOf(winter, "Europe/Berlin").toString()).toBe(
			"2026-12-12T17:00:00Z",
		);
		expect(instantOf(summer, "Europe/Berlin").toString()).toBe(
			"2026-07-12T16:00:00Z",
		);
	});

	it("takes the later time for a wall-clock value inside a DST gap", () => {
		// 2026-03-29 02:30 does not exist in Europe/Berlin; compatible disambiguation shifts it forward.
		const gap = Temporal.PlainDateTime.from("2026-03-29T02:30:00");
		expect(instantOf(gap, "Europe/Berlin").toString()).toBe(
			"2026-03-29T01:30:00Z",
		);
	});
});

describe("ics", () => {
	it("writes a timed event in UTC with CRLF endings and a stable stamp", () => {
		const text = buildIcs(event(), "Europe/Berlin");
		expect(text.endsWith("\r\n")).toBe(true);
		expect(text).toContain("DTSTART:20261212T170000Z\r\n");
		expect(text).toContain("DTEND:20261212T183000Z\r\n");
		expect(text).toContain("DTSTAMP:20261201T100000Z\r\n");
		expect(buildIcs(event(), "Europe/Berlin")).toBe(text);
	});

	it("parses back with ical.js to the same UID, summary, status and times", () => {
		const parsed = parsedEvent(buildIcs(event(), "Europe/Berlin"));
		expect(parsed.getFirstPropertyValue("uid")).toBe("u-1@example.org");
		expect(parsed.getFirstPropertyValue("summary")).toBe("Board meeting");
		expect(parsed.getFirstPropertyValue("status")).toBe("CONFIRMED");
		const start = parsed.getFirstPropertyValue("dtstart") as ICAL.Time;
		expect(start.toICALString()).toBe("20261212T170000Z");
	});

	it("omits DTEND for a timed event without an end", () => {
		const text = buildIcs(event({ end: undefined }), "UTC");
		expect(text).not.toContain("DTEND");
	});

	it("writes an all-day event as VALUE=DATE with an exclusive end", () => {
		const text = buildIcs(
			event({
				start: Temporal.PlainDate.from("2026-12-12"),
				end: Temporal.PlainDate.from("2026-12-13"),
			}),
			"Europe/Berlin",
		);
		expect(text).toContain("DTSTART;VALUE=DATE:20261212\r\n");
		expect(text).toContain("DTEND;VALUE=DATE:20261214\r\n");
		const start = parsedEvent(text).getFirstPropertyValue(
			"dtstart",
		) as ICAL.Time;
		expect(start.isDate).toBe(true);
	});

	it("writes an all-day event without an end and no DTEND", () => {
		const text = buildIcs(
			event({ start: Temporal.PlainDate.from("2026-12-12"), end: undefined }),
			"UTC",
		);
		expect(text).toContain("DTSTART;VALUE=DATE:20261212\r\n");
		expect(text).not.toContain("DTEND");
	});

	it("rejects mixed wall-clock kinds", () => {
		expect(() =>
			buildIcs(event({ start: Temporal.PlainDate.from("2026-12-12") }), "UTC"),
		).toThrow(RangeError);
		expect(() =>
			buildIcs(event({ end: Temporal.PlainDate.from("2026-12-12") }), "UTC"),
		).toThrow(RangeError);
	});

	it("escapes text values and keeps description, location and url", () => {
		const text = buildIcs(
			event({
				title: "Budget; review, final\\draft",
				description: "line one\nline two",
				location: "Room 4",
				url: "https://example.org/meeting",
			}),
			"UTC",
		);
		const parsed = parsedEvent(text);
		expect(parsed.getFirstPropertyValue("summary")).toBe(
			"Budget; review, final\\draft",
		);
		expect(parsed.getFirstPropertyValue("description")).toBe(
			"line one\nline two",
		);
		expect(parsed.getFirstPropertyValue("location")).toBe("Room 4");
		expect(parsed.getFirstPropertyValue("url")).toBe(
			"https://example.org/meeting",
		);
	});

	it("omits empty optional text", () => {
		const text = buildIcs(
			event({ description: "", location: "", url: "" }),
			"UTC",
		);
		expect(text).not.toContain("DESCRIPTION");
		expect(text).not.toContain("LOCATION");
		expect(text).not.toContain("URL");
	});

	it("writes a tentative event as STATUS:TENTATIVE", () => {
		const parsed = parsedEvent(buildIcs(event({ status: "TENTATIVE" }), "UTC"));
		expect(parsed.getFirstPropertyValue("status")).toBe("TENTATIVE");
	});

	it("folds long lines at 75 octets, never inside a multi-byte character", () => {
		const title = "ä".repeat(120);
		const text = buildIcs(event({ title }), "UTC");
		for (const line of text.split("\r\n")) {
			expect(new TextEncoder().encode(line).byteLength).toBeLessThanOrEqual(75);
		}
		expect(parsedEvent(text).getFirstPropertyValue("summary")).toBe(title);
	});
});

describe("attendees", () => {
	const invited = event({
		sequence: 3,
		attendees: [
			{ id: "a-1", name: "Ana", reply: "accepted" },
			{ id: "a-2", name: "Ben", reply: "declined" },
			{ id: "a-3", name: "Cleo", reply: "tentative" },
			{ id: "a-4", name: "Dora" },
		],
	});

	it("are written by name with their answer, without an address, and no server is to invite them", () => {
		const text = buildIcs(invited, "UTC");
		const parsed = parsedEvent(text);
		const attendees = parsed.getAllProperties("attendee");
		expect(
			attendees.map((item) => [
				item.getParameter("cn"),
				item.getParameter("partstat"),
				item.getFirstValue(),
			]),
		).toEqual([
			["Ana", "ACCEPTED", "MAILTO:a-1@attendee.invalid"],
			["Ben", "DECLINED", "MAILTO:a-2@attendee.invalid"],
			["Cleo", "TENTATIVE", "MAILTO:a-3@attendee.invalid"],
			["Dora", "NEEDS-ACTION", "MAILTO:a-4@attendee.invalid"],
		]);
		for (const item of attendees) {
			expect(item.getParameter("schedule-agent")).toBe("NONE");
		}
		expect(parsed.getFirstPropertyValue("sequence")).toBe(3);
		expect(text).not.toContain("ORGANIZER");
	});
});

describe("buildICS (a feed of several events)", () => {
	it("writes one VEVENT per entry, in order, each in its own zone", () => {
		const text = buildICS([
			{
				event: event({ uid: "a@example.org" }),
				zone: "Europe/Berlin",
			},
			{
				event: event({
					uid: "b@example.org",
					start: Temporal.PlainDate.from("2026-12-24"),
					end: Temporal.PlainDate.from("2026-12-26"),
					status: "CANCELLED",
				}),
				zone: "UTC",
			},
		]);
		const root = new ICAL.Component(ICAL.parse(text));
		const events = root.getAllSubcomponents("vevent");
		expect(events.map((item) => item.getFirstPropertyValue("uid"))).toEqual([
			"a@example.org",
			"b@example.org",
		]);
		const [timed, allDay] = events;
		// 18:00 in Berlin in winter is 17:00 UTC.
		expect(startOf(timed!)).toBe("20261212T170000Z");
		// The all-day event ends on its last day: the format's end is the day after, written as a date.
		expect(text).toContain("DTEND;VALUE=DATE:20261227\r\n");
		expect(allDay!.getFirstPropertyValue("status")).toBe("CANCELLED");
	});

	it("writes a calendar with no events as a valid, empty calendar", () => {
		const text = buildICS([]);
		const root = new ICAL.Component(ICAL.parse(text));
		expect(root.name).toBe("vcalendar");
		expect(root.getAllSubcomponents("vevent")).toEqual([]);
	});

	it("keeps buildIcs as the one-event form of the same writer", () => {
		const single = event();
		expect(buildIcs(single, "UTC")).toBe(
			buildICS([{ event: single, zone: "UTC" }]),
		);
	});
});
