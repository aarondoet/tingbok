import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import {
	dueReminders,
	effectiveSettings,
	reminderInstant,
	type ReminderSettings,
} from "./schedule.ts";

const settings: ReminderSettings = {
	enabled: true,
	offsetsDays: [1, 0],
	afterCreatedDays: [7],
	overdueRepeatDays: 7,
	sendTime: "08:00",
};
const zone = "Europe/Berlin";
const todo = { due: "2026-12-20", createdOn: "2026-12-01" };
const kinds = (
	now: string,
	over: Partial<ReminderSettings> = {},
	of: { due: string | null; createdOn: string } = todo,
) =>
	dueReminders(
		of,
		{ ...settings, ...over },
		zone,
		Temporal.Instant.from(now),
	).map((found) => `${found.kind}@${found.anchor}`);

describe("the scheduled reminders", () => {
	it("are due from the send time of their day, in the protocol's zone", () => {
		// 08:00 in Berlin is 07:00 UTC in December.
		expect(kinds("2026-12-19T06:59:00Z")).toEqual([]);
		expect(kinds("2026-12-19T07:00:00Z")).toEqual(["due-1@2026-12-20"]);
		expect(kinds("2026-12-20T07:00:00Z")).toEqual([
			"due-1@2026-12-20",
			"due-0@2026-12-20",
		]);
		expect(kinds("2026-12-08T07:00:00Z")).toEqual(["created+7@2026-12-01"]);
	});

	it("are skipped once they are more than two days old", () => {
		expect(kinds("2026-12-10T07:00:00Z")).toEqual(["created+7@2026-12-01"]);
		expect(kinds("2026-12-10T07:00:01Z")).toEqual([]);
	});

	it("repeat for an overdue todo, only the latest one", () => {
		expect(kinds("2026-12-27T07:00:00Z")).toEqual(["overdue+7@2026-12-20"]);
		expect(kinds("2027-01-03T06:00:00Z")).toEqual([]);
		expect(kinds("2027-01-03T08:00:00Z")).toEqual(["overdue+14@2026-12-20"]);
		expect(kinds("2026-12-27T07:00:00Z", { overdueRepeatDays: null })).toEqual(
			[],
		);
	});

	it("work without a due date", () => {
		const undated = { due: null, createdOn: "2026-12-01" };
		expect(kinds("2026-12-08T07:00:00Z", {}, undated)).toEqual([
			"created+7@2026-12-01",
		]);
		expect(
			kinds("2026-12-08T07:00:00Z", { afterCreatedDays: [] }, undated),
		).toEqual([]);
	});

	it("keep the wall-clock time over a change to summer time", () => {
		const spring = { due: "2027-03-28", createdOn: "2027-03-01" };
		// On the day of the change 08:00 in Berlin is 06:00 UTC.
		expect(kinds("2027-03-28T05:59:00Z", { offsetsDays: [0] }, spring)).toEqual(
			[],
		);
		expect(kinds("2027-03-28T06:00:00Z", { offsetsDays: [0] }, spring)).toEqual(
			["due-0@2027-03-28"],
		);
	});

	it("take a meeting type's values where it sets one", () => {
		expect(effectiveSettings(settings, undefined)).toEqual(settings);
		expect(
			effectiveSettings(settings, {
				enabled: false,
				offsetsDays: undefined,
				afterCreatedDays: [],
				overdueRepeatDays: null,
			}),
		).toEqual({
			...settings,
			enabled: false,
			afterCreatedDays: [],
			overdueRepeatDays: null,
		});
	});
});

describe("a one-off reminder", () => {
	const options = {
		draftedAt: "2027-03-27T13:00:00Z",
		timeZone: zone,
		sendTime: "08:00",
	};
	const instant = (remind: string, over: object = {}) =>
		reminderInstant(remind, { ...options, ...over })?.toString();

	it("is a wall-clock time, or a date at the send time", () => {
		expect(instant("2026-12-24 18:30")).toBe("2026-12-24T17:30:00Z");
		expect(instant("2026-12-24T18:30")).toBe("2026-12-24T17:30:00Z");
		expect(instant("2026-12-24")).toBe("2026-12-24T07:00:00Z");
	});

	it("counts a relative value from the draft instant, days on the calendar", () => {
		expect(instant("+10h")).toBe("2027-03-27T23:00:00Z");
		expect(instant("+30m")).toBe("2027-03-27T13:30:00Z");
		// 14:00 in Berlin the next day, when the clocks moved on: 23 hours later.
		expect(instant("+1d")).toBe("2027-03-28T12:00:00Z");
		expect(instant("+1w")).toBe("2027-04-03T12:00:00Z");
		expect(instant("+1d", { draftedAt: null })).toBeUndefined();
	});
});
