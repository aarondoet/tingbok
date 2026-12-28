import { Temporal } from "@tingbok/plugin-sdk/time";
import { afterEach, beforeEach, expect, it } from "vitest";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { saysOf, whenParts } from "./invitations.ts";
import type { StoredPayload } from "./payload.ts";

// The texts of the plugin, not samples: this is about what the lines say.
beforeEach(() =>
	setContextProvider(() => ({
		locale: "en",
		sources: Array.from({ length: 200 }, (_, id) => id),
		epoch: 0,
	})),
);
afterEach(() => setContextProvider(() => undefined));

it("names the dates that differ and are still to come, by their old or their new day", () => {
	const details = {
		title: "Choir",
		allDay: false,
		status: "confirmed" as const,
		reminders: [],
		location: "Hall",
	};
	const start = "2027-02-01T18:00:00";
	const moved = (day: string, more: object = {}) => ({
		at: `${day}T18:00:00`,
		event: { ...details, start: `${day}T19:00:00`, ...more },
	});
	const payload = {
		...details,
		start,
		recurrence: {
			rule: "FREQ=WEEKLY;BYDAY=MO",
			exceptions: [
				// Over: cancelled, and changed.
				{ at: "2027-02-01T18:00:00" },
				moved("2027-02-08"),
				// Moved from the past to a day that is still to come.
				moved("2027-02-15", { start: "2027-02-26T18:00:00" }),
				{ at: "2027-02-22T18:00:00" },
				moved("2027-03-01", { status: "cancelled" }),
				moved("2027-03-08", { title: "Concert", location: "Church" }),
				moved("2027-03-15", { location: undefined }),
			],
		},
	} as unknown as StoredPayload;
	const { differing } = whenParts(
		payload,
		"UTC",
		Temporal.Instant.from("2027-02-20T12:00:00Z"),
		"en",
	);
	expect(differing.map((line) => line.replaceAll("\u202f", " "))).toEqual([
		"Feb 15, 2027: Feb 26, 2027, 6:00 PM (UTC)",
		"Feb 22, 2027: does not take place",
		"Mar 1, 2027: does not take place",
		"Mar 8, 2027: Concert, Mar 8, 2027, 7:00 PM (UTC), and Church",
		"Mar 15, 2027: Mar 15, 2027, 7:00 PM (UTC)",
	]);
});

it("tells a cancelled date from one that only moved", () => {
	const details = {
		title: "Choir",
		allDay: false,
		status: "confirmed" as const,
		reminders: [],
		start: "2027-02-01T18:00:00",
	};
	const says = (status: string) =>
		saysOf({
			...details,
			recurrence: {
				rule: "FREQ=WEEKLY",
				exceptions: [{ at: details.start, event: { ...details, status } }],
			},
		} as unknown as StoredPayload);
	expect(says("cancelled")).not.toBe(says("confirmed"));
	expect(says("tentative")).toBe(says("confirmed"));
});
