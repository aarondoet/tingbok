import type { SyntaxRoot } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it, vi } from "vitest";
import {
	dateText,
	meetingOriginKey,
	meetingsIn,
	plannedDateIn,
	plannedDateOf,
	protocolSourceKey,
	recurrenceOriginKey,
	recurrenceStarts,
} from "./model.ts";

vi.mock("./i18n.gen.js", () => ({
	m: { title: () => "", description: () => "" },
}));

/** A tree node of a meeting block, with its front matter data. */
function block(data: unknown, lang = "meeting") {
	return { type: "block", lang, frontMatter: { data }, body: "" };
}

describe("the text of a planned protocol's date", () => {
	it("writes a date alone, and a date with a minute of the time", () => {
		expect(dateText(Temporal.PlainDate.from("2027-02-01"))).toBe("2027-02-01");
		expect(dateText(Temporal.PlainDateTime.from("2027-02-01T19:05:00"))).toBe(
			"2027-02-01 19:05",
		);
	});

	it("reads the date of a meeting block back as a date or a date-time", () => {
		expect(plannedDateOf({ date: "2027-02-01" }).toString()).toBe("2027-02-01");
		expect(plannedDateOf({ date: "2027-02-01 19:05" }).toString()).toBe(
			"2027-02-01T19:05:00",
		);
	});

	it("is read from a front matter once it is a whole date", () => {
		const read = (value: unknown) => plannedDateIn(value)?.toString();
		expect(read("2027-02-01")).toBe("2027-02-01");
		expect(read("2027-02-01T19:05")).toBe("2027-02-01T19:05:00");
		for (const typed of ["2027-02-0", "2027-02-31", "", 2027, null]) {
			expect(read(typed)).toBeUndefined();
		}
	});
});

describe("the origin and source keys", () => {
	it("are stable names per meeting, per recurrence date and per protocol", () => {
		expect(meetingOriginKey("N-3")).toBe("builtin:meetings/meeting:N-3");
		expect(recurrenceOriginKey("t-1", "2027-02-01")).toBe(
			"builtin:meetings/recurrence:t-1:2027-02-01",
		);
		expect(protocolSourceKey("p-1")).toBe("builtin:meetings/meeting:p-1");
	});
});

describe("the meetings a tree holds", () => {
	it("finds the identified meeting blocks in document order, at any depth", () => {
		const tree = {
			type: "root",
			children: [
				block({ id: "N-1", date: "2027-02-01" }),
				"text",
				null,
				{
					type: "section",
					children: [
						block({ id: "N-2", date: "2027-03-01 18:00", agenda: ["Plans"] }),
					],
				},
				block({ date: "2027-04-01" }),
				block({ id: "N-3", date: "not a date" }),
				block({ id: "N-4", date: "2027-05-01" }, "motion"),
			],
		} as unknown as SyntaxRoot;
		expect(meetingsIn(tree).map((found) => found.id)).toEqual(["N-1", "N-2"]);
		expect(meetingsIn(tree)[1]!.data.agenda).toEqual(["Plans"]);
	});

	it("skips a meeting inside an internal scope, at any depth, and keeps the public ones", () => {
		const tree = {
			type: "root",
			children: [
				{ ...block({ id: "N-5", date: "2027-06-01" }), access: "internal" },
				{
					type: "section",
					access: "public",
					children: [
						{ ...block({ id: "N-6", date: "2027-06-02" }), access: "internal" },
						{ ...block({ id: "N-7", date: "2027-06-03" }), access: "public" },
					],
				},
				{
					type: "section",
					access: "internal",
					children: [
						{ ...block({ id: "N-8", date: "2027-06-04" }), access: "public" },
					],
				},
			],
		} as unknown as SyntaxRoot;
		expect(meetingsIn(tree).map((found) => found.id)).toEqual(["N-7"]);
	});

	it("is empty for a tree without children", () => {
		expect(meetingsIn({ type: "root" } as unknown as SyntaxRoot)).toEqual([]);
	});
});

describe("the dates of a recurrence", () => {
	const monthly = {
		rrule: "FREQ=MONTHLY;BYDAY=1TU",
		dtstart: "2027-01-05T19:00:00",
	};

	it("gives the start times in a range, inclusive, with their time of day", () => {
		const starts = recurrenceStarts(
			monthly,
			Temporal.PlainDate.from("2027-02-01"),
			Temporal.PlainDate.from("2027-04-30"),
		);
		expect(starts.map((start) => start.toString())).toEqual([
			"2027-02-02T19:00:00",
			"2027-03-02T19:00:00",
			"2027-04-06T19:00:00",
		]);
	});

	it("leaves out the excluded dates", () => {
		const starts = recurrenceStarts(
			{ ...monthly, exdates: ["2027-03-02T19:00:00"] },
			Temporal.PlainDate.from("2027-02-01"),
			Temporal.PlainDate.from("2027-04-30"),
		);
		expect(starts.map((start) => start.toString())).toEqual([
			"2027-02-02T19:00:00",
			"2027-04-06T19:00:00",
		]);
	});
});
