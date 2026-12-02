import { describe, expect, it } from "vitest";
import { Temporal } from "../time/index.ts";
import {
	clockIssue,
	dayPeriods,
	isTimeInRange,
	parseTime,
	timeSlots,
} from "./time-picker.ts";

const t = (text: string) => Temporal.PlainTime.from(text);
const hm = (time: Temporal.PlainTime | undefined) =>
	time?.toString({ smallestUnit: "minute" });

describe("timeSlots", () => {
	it("lists the day's times at the step", () => {
		const slots = timeSlots(30).map(hm);
		expect(slots).toHaveLength(48);
		expect(slots.slice(0, 3)).toEqual(["00:00", "00:30", "01:00"]);
		expect(slots.at(-1)).toBe("23:30");
		expect(timeSlots(60 * 24)).toHaveLength(1);
	});

	it("keeps to min and max", () => {
		expect(timeSlots(60, t("08:30"), t("11:00")).map(hm)).toEqual([
			"09:00",
			"10:00",
			"11:00",
		]);
	});
});

describe("isTimeInRange", () => {
	it("checks optional bounds", () => {
		expect(isTimeInRange(t("08:00"), t("08:00"), t("09:00"))).toBe(true);
		expect(isTimeInRange(t("07:59"), t("08:00"), undefined)).toBe(false);
		expect(isTimeInRange(t("09:01"), undefined, t("09:00"))).toBe(false);
		expect(isTimeInRange(t("23:59"), undefined, undefined)).toBe(true);
	});
});

describe("dayPeriods", () => {
	it("reads the day period markers of a 12-hour clock", () => {
		expect(dayPeriods("1:00 AM", "1:00 PM")).toEqual({ am: "am", pm: "pm" });
		expect(dayPeriods("1:00 a.m.", "1:00 p.m.")).toEqual({
			am: "am",
			pm: "pm",
		});
		expect(dayPeriods("午前1:00", "午後1:00")).toEqual({
			am: "午前",
			pm: "午後",
		});
	});

	it("finds none on a 24-hour clock", () => {
		expect(dayPeriods("01:00", "13:00")).toBeUndefined();
	});
});

describe("parseTime", () => {
	const twelve = { am: "am", pm: "pm" };

	it("reads 24-hour times", () => {
		expect(hm(parseTime("14:30", undefined))).toBe("14:30");
		expect(hm(parseTime("9.05", undefined))).toBe("09:05");
		expect(hm(parseTime("9", undefined))).toBe("09:00");
		expect(hm(parseTime("1430", undefined))).toBe("14:30");
		expect(hm(parseTime("930", undefined))).toBe("09:30");
		expect(hm(parseTime(" 00:00 ", undefined))).toBe("00:00");
		expect(hm(parseTime("2:30 pm", undefined))).toBe("14:30");
		expect(hm(parseTime("9 am", undefined))).toBe("09:00");
		expect(parseTime("9 Uhr", undefined)).toBeUndefined();
	});

	it("reads 12-hour times with the locale's markers", () => {
		expect(hm(parseTime("2:30 PM", twelve))).toBe("14:30");
		expect(hm(parseTime("2:30 p.m.", twelve))).toBe("14:30");
		expect(hm(parseTime("12:15 am", twelve))).toBe("00:15");
		expect(hm(parseTime("12 PM", twelve))).toBe("12:00");
		expect(hm(parseTime("11pm", twelve))).toBe("23:00");
		expect(hm(parseTime("14:30", twelve))).toBe("14:30");
		expect(hm(parseTime("2p", twelve))).toBe("14:00");
		expect(hm(parseTime("7a", twelve))).toBe("07:00");
		expect(hm(parseTime("午後2:30", { am: "午前", pm: "午後" }))).toBe("14:30");
	});

	it("rejects anything else", () => {
		for (const text of [
			"",
			"x",
			"24:00",
			"12:60",
			"1:2:3",
			"13 pm",
			"0 am",
			"12345",
		]) {
			expect(parseTime(text, twelve), text).toBeUndefined();
		}
	});
});

describe("clockIssue", () => {
	const zone = "Europe/Berlin";

	it("finds times skipped when the clocks go forward", () => {
		const issue = clockIssue(
			Temporal.PlainDate.from("2026-03-29"),
			t("02:30"),
			zone,
		);
		expect(issue?.kind).toBe("gap");
		expect(issue?.kind === "gap" && hm(issue.becomes)).toBe("03:30");
	});

	it("finds times that occur twice when the clocks go back", () => {
		expect(
			clockIssue(Temporal.PlainDate.from("2026-10-25"), t("02:30"), zone),
		).toEqual({ kind: "ambiguous" });
	});

	it("finds nothing on ordinary times and days", () => {
		expect(
			clockIssue(Temporal.PlainDate.from("2026-03-29"), t("03:30"), zone),
		).toBeUndefined();
		expect(
			clockIssue(Temporal.PlainDate.from("2026-03-28"), t("02:30"), zone),
		).toBeUndefined();
		expect(
			clockIssue(Temporal.PlainDate.from("2026-03-29"), t("02:30"), "UTC"),
		).toBeUndefined();
	});
});
