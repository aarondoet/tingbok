import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { meetingBlock, MEETING_ID, parseMeetingDate } from "./block.ts";

vi.mock("./i18n.gen.js", () => ({
	m: { title: () => "", description: () => "" },
}));

describe("the date of a meeting block", () => {
	it("reads a date alone as a plain date, and a date with a time as a plain date-time", () => {
		expect(parseMeetingDate("2027-02-01")?.toString()).toBe("2027-02-01");
		expect(parseMeetingDate("2027-02-01 19:30")?.toString()).toBe(
			"2027-02-01T19:30:00",
		);
		expect(parseMeetingDate("2027-02-01T19:30")?.toString()).toBe(
			"2027-02-01T19:30:00",
		);
	});

	it("refuses text in any other form, and a date that does not exist", () => {
		expect(parseMeetingDate("1 Feb 2027")).toBeUndefined();
		expect(parseMeetingDate("2027-02-30")).toBeUndefined();
		expect(parseMeetingDate("2027-02-01 25:00")).toBeUndefined();
	});
});

describe("the front matter of the block", () => {
	it("needs a date and accepts an identity in the compile's form", () => {
		expect(MEETING_ID.test("N-12")).toBe(true);
		expect(MEETING_ID.test("T-12")).toBe(false);
		const parsed = v.parse(meetingBlock, {
			id: "N-1",
			date: "2027-02-01 19:00",
			title: " Budget ",
			agenda: ["Budget"],
		});
		expect(parsed).toEqual({
			id: "N-1",
			date: "2027-02-01 19:00",
			title: "Budget",
			agenda: ["Budget"],
		});
		expect(v.safeParse(meetingBlock, { title: "No date" }).success).toBe(false);
		expect(v.safeParse(meetingBlock, { date: "not a date" }).success).toBe(
			false,
		);
		expect(
			v.safeParse(meetingBlock, { id: "X-1", date: "2027-02-01" }).success,
		).toBe(false);
	});

	it("gives an empty agenda when none is written", () => {
		expect(v.parse(meetingBlock, { date: "2027-02-01" }).agenda).toEqual([]);
	});
});
