import { describe, expect, it } from "vitest";
import {
	applyPull,
	isStale,
	pullKeyOf,
	rowsOf,
	PULL_INTERVAL,
} from "./pull.ts";
import { Temporal } from "@tingbok/plugin-sdk/time";

const NOW = Temporal.Instant.from("2027-01-01T10:00:00Z");

describe("rowsOf", () => {
	it("gives no rows for an object that does not parse", () => {
		expect(
			rowsOf(
				"c",
				{
					href: "https://dav.example/x.ics",
					etag: null,
					data: "not calendar text",
				},
				NOW.toString(),
			),
		).toEqual([]);
	});

	it("gives one row per event, with the optional fields as nulls", () => {
		const rows = rowsOf(
			"cal-1",
			{
				href: "https://dav.example/x.ics",
				etag: '"e"',
				data: [
					"BEGIN:VCALENDAR",
					"VERSION:2.0",
					"BEGIN:VEVENT",
					"UID:x",
					"DTSTART:20270101T100000Z",
					"SUMMARY:Plain",
					"END:VEVENT",
					"END:VCALENDAR",
				].join("\r\n"),
			},
			NOW.toString(),
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			calendarId: "cal-1",
			href: "https://dav.example/x.ics",
			recurrenceKey: "",
			uid: "x",
			etag: '"e"',
			summary: "Plain",
			location: null,
			endWall: null,
			tzid: "UTC",
			recurs: false,
			status: "confirmed",
			updatedAt: NOW.toString(),
		});
	});
});

describe("isStale and the slot key", () => {
	it("treats a mirror as stale when it was never pulled or is older than the interval", () => {
		expect(isStale(null, NOW)).toBe(true);
		expect(
			isStale(
				NOW.subtract(PULL_INTERVAL).subtract({ seconds: 1 }).toString(),
				NOW,
			),
		).toBe(true);
		expect(
			isStale(NOW.subtract(PULL_INTERVAL).add({ seconds: 1 }).toString(), NOW),
		).toBe(false);
	});

	it("keys a pull by its slot, so one slot queues one pull", () => {
		const first = pullKeyOf("cal", NOW);
		expect(pullKeyOf("cal", NOW.add({ seconds: 10 }))).toBe(first);
		expect(pullKeyOf("cal", NOW.add(PULL_INTERVAL))).not.toBe(first);
	});
});

describe("applyPull", () => {
	it("applies nothing when the calendar is gone", async () => {
		const db = {
			transaction: async (work: (tx: unknown) => unknown) =>
				work({
					select: () => ({
						from: () => ({
							where: () => ({ for: async () => [] }),
						}),
					}),
				}),
		};
		const outcome = await applyPull(
			db as never,
			{ now: () => NOW },
			"missing",
			null,
			{ changed: [], removed: [] },
		);
		expect(outcome).toBe("gone");
	});
});
