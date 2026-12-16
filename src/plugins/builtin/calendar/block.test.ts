import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
	BLOCK_LANG,
	blockData,
	captureBody,
	sharedIdsOf,
	windowOf,
} from "./block.ts";

const instant = (text: string) => Temporal.Instant.from(text);

describe("the calendar block's front matter", () => {
	it("takes the defaults: thirty days from the protocol's date, of the type's shared calendar", () => {
		const data = v.parse(blockData, {});
		expect(data).toEqual({ from: "protocol", calendars: ["type"] });
		expect(BLOCK_LANG).toBe("calendar");
	});

	it("accepts the documented values and refuses the rest", () => {
		expect(
			v.parse(blockData, {
				range: "P7D",
				from: "2026-12-24",
				calendars: ["c1", "type"],
				max: 5,
				captured: "2026-12-16T10:00:00Z",
			}),
		).toEqual({
			range: "P7D",
			from: "2026-12-24",
			calendars: ["c1", "type"],
			max: 5,
			captured: "2026-12-16T10:00:00Z",
		});
		expect(v.safeParse(blockData, { range: "soon" }).success).toBe(false);
		expect(v.safeParse(blockData, { from: "tomorrow" }).success).toBe(false);
		expect(v.safeParse(blockData, { from: "now" }).success).toBe(true);
		expect(v.safeParse(blockData, { max: 0 }).success).toBe(false);
		expect(v.safeParse(blockData, { captured: "yesterday" }).success).toBe(
			false,
		);
	});
});

describe("the time window of a block", () => {
	const zone = "Europe/Berlin";
	const now = instant("2026-12-16T10:00:00Z");

	it("starts at the start of the protocol's day in the zone and runs for the range", () => {
		const window = windowOf(
			v.parse(blockData, { range: "P2D" }),
			{ date: Temporal.PlainDate.from("2026-12-24") },
			now,
			zone,
		);
		expect(window.from.toString()).toBe("2026-12-23T23:00:00Z");
		expect(window.to.toString()).toBe("2026-12-25T23:00:00Z");
	});

	it("starts at the protocol's time when it has one", () => {
		const window = windowOf(
			v.parse(blockData, {}),
			{ date: Temporal.PlainDateTime.from("2026-12-24T18:30:00") },
			now,
			zone,
		);
		expect(window.from.toString()).toBe("2026-12-24T17:30:00Z");
	});

	it("starts at now, or at a date the block names", () => {
		const protocol = { date: Temporal.PlainDate.from("2026-12-24") };
		expect(
			windowOf(v.parse(blockData, { from: "now" }), protocol, now, zone).from,
		).toEqual(now);
		expect(
			windowOf(
				v.parse(blockData, { from: "2027-01-05" }),
				protocol,
				now,
				zone,
			).from.toString(),
		).toBe("2027-01-04T23:00:00Z");
	});

	it("spans a day of the spring change of the clocks as twenty-three hours", () => {
		// Berlin moves to summer time on 2027-03-28: the day after the change begins at 22:00 UTC.
		const window = windowOf(
			v.parse(blockData, { range: "P1D" }),
			{ date: Temporal.PlainDate.from("2027-03-28") },
			now,
			zone,
		);
		expect(window.from.toString()).toBe("2027-03-27T23:00:00Z");
		expect(window.to.toString()).toBe("2027-03-28T22:00:00Z");
	});
});

describe("the calendars a block names", () => {
	it("resolves `type` to the meeting type's shared calendar, once, and keeps the others", () => {
		const data = v.parse(blockData, { calendars: ["type", "c1", "c1"] });
		expect(sharedIdsOf(data, "type-cal")).toEqual(["type-cal", "c1"]);
	});

	it("names nothing for `type` when the meeting type has no shared calendar", () => {
		expect(sharedIdsOf(v.parse(blockData, {}), undefined)).toEqual([]);
	});
});

describe("the captured list", () => {
	it("writes one line per event, with its wall-clock start and its calendar", () => {
		expect(
			captureBody([
				{
					title: "Standup",
					start: "2026-12-24T09:00:00",
					allDay: false,
					calendarName: "Team",
				},
				{
					title: "Offsite",
					start: "2026-12-25",
					allDay: true,
					calendarName: "Office",
				},
			]),
		).toBe("- 2026-12-24 09:00 Standup (Team)\n- 2026-12-25 Offsite (Office)");
	});

	it("keeps a title on one line and takes at most the maximum", () => {
		expect(
			captureBody(
				[
					{
						title: "Line one\n  line two",
						start: "2026-12-24T09:00:00",
						allDay: false,
						calendarName: "Team",
					},
					{
						title: "Second",
						start: "2026-12-25T09:00:00",
						allDay: false,
						calendarName: "Team",
					},
				],
				1,
			),
		).toBe("- 2026-12-24 09:00 Line one line two (Team)");
	});

	it("is empty when there are no events", () => {
		expect(captureBody([])).toBe("");
	});
});
