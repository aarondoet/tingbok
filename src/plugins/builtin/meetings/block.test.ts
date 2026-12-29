import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import {
	isMeetingUrl,
	isSuppliedUrl,
	meetingBlock,
	MEETING_ID,
	MEETING_URL_MAX,
	parseMeetingDate,
	shownMeeting,
} from "./block.ts";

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

describe("the online meeting URL", () => {
	it("accepts https URLs without credentials", () => {
		expect(isMeetingUrl("https://meet.example.org/room?x=1")).toBe(true);
		expect(
			v.parse(meetingBlock, {
				date: "2027-02-01",
				url: " https://meet.example.org/a ",
			}).url,
		).toBe("https://meet.example.org/a");
	});

	it("refuses other schemes, credentials, text that is no URL and a too long URL", () => {
		for (const text of [
			"http://meet.example.org",
			"javascript:alert(1)",
			"https://user:pw@meet.example.org",
			"https://user@meet.example.org",
			"meet.example.org",
			"",
		]) {
			expect(isMeetingUrl(text)).toBe(false);
		}
		const long = `https://meet.example.org/${"a".repeat(MEETING_URL_MAX)}`;
		expect(isSuppliedUrl(long, "https://site.example.org")).toBe(false);
		expect(
			v.safeParse(meetingBlock, { date: "2027-02-01", url: long }).success,
		).toBe(false);
	});

	it("accepts a URL of this site from another plugin, also without https", () => {
		const site = "http://localhost:5173/";
		expect(isSuppliedUrl("https://meet.example.org/a", site)).toBe(true);
		expect(isSuppliedUrl("http://localhost:5173", site)).toBe(true);
		expect(isSuppliedUrl("http://localhost:5173/x/a?b=1", site)).toBe(true);
		for (const text of [
			"http://localhost:51730/x",
			"http://meet.example.org/a",
			"http://user@localhost:5173/x",
			"/x/a",
		]) {
			expect(isSuppliedUrl(text, site)).toBe(false);
		}
	});
});

describe("what a block shows", () => {
	it("reads the fields, also while the text is unfinished", () => {
		expect(
			shownMeeting({
				date: "2027-02-01",
				title: "Board",
				location: "Room 2",
				url: " https://meet.example.org/a ",
				agenda: ["Budget", 3],
			}),
		).toEqual({
			date: "2027-02-01",
			title: "Board",
			location: "Room 2",
			url: "https://meet.example.org/a",
			agenda: ["Budget"],
		});
		const nothing = { date: "", title: "", location: "", url: "", agenda: [] };
		expect(shownMeeting({})).toEqual(nothing);
		expect(
			shownMeeting({ date: 5, url: "http://meet.example.org", agenda: "x" }),
		).toEqual(nothing);
	});
});
