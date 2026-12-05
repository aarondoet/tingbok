import { describe, expect, it } from "vitest";
import { Temporal } from "../time/index.ts";
import {
	clampDate,
	dateOrder,
	isInRange,
	isMonthInRange,
	isYearInRange,
	monthGrid,
	moveDate,
	moveInGrid,
	parseDate,
	SAMPLE_DATE,
	weekdays,
	yearPageStart,
	YEARS_PER_PAGE,
} from "./date-picker.ts";

const d = (text: string) => Temporal.PlainDate.from(text);
const iso = (date: Temporal.PlainDate | undefined) => date?.toString();

describe("monthGrid", () => {
	it("fills whole weeks from the first day of the week, leaving other months empty", () => {
		const grid = monthGrid(Temporal.PlainYearMonth.from("2026-12"), 1);
		expect(grid).toHaveLength(5);
		expect(grid[0]!.map(iso)).toEqual([
			undefined,
			"2026-12-01",
			"2026-12-02",
			"2026-12-03",
			"2026-12-04",
			"2026-12-05",
			"2026-12-06",
		]);
		expect(grid[4]!.map(iso)).toEqual([
			"2026-12-28",
			"2026-12-29",
			"2026-12-30",
			"2026-12-31",
			undefined,
			undefined,
			undefined,
		]);
	});

	it("starts on Sunday when asked", () => {
		const grid = monthGrid(Temporal.PlainYearMonth.from("2026-11"), 7);
		expect(iso(grid[0]![0])).toBe("2026-11-01");
		expect(grid).toHaveLength(5);
	});

	it("lists each day of a month with a clock change exactly once", () => {
		for (const month of ["2026-03", "2026-10"]) {
			const days = monthGrid(Temporal.PlainYearMonth.from(month), 1)
				.flat()
				.filter((day) => day !== undefined);
			expect(days).toHaveLength(31);
			expect(new Set(days.map(iso)).size).toBe(31);
		}
		const march = monthGrid(Temporal.PlainYearMonth.from("2026-03"), 1);
		expect(iso(march[4]![6])).toBe("2026-03-29");
	});

	it("handles February in leap and common years", () => {
		const count = (month: string) =>
			monthGrid(Temporal.PlainYearMonth.from(month), 1).flat().filter(Boolean)
				.length;
		expect(count("2028-02")).toBe(29);
		expect(count("2026-02")).toBe(28);
		expect(monthGrid(Temporal.PlainYearMonth.from("2027-02"), 1)).toHaveLength(
			4,
		);
	});
});

describe("weekdays", () => {
	it("lists one date per weekday column, starting on the first day of the week", () => {
		expect(weekdays(1).map((day) => day.dayOfWeek)).toEqual([
			1, 2, 3, 4, 5, 6, 7,
		]);
		expect(weekdays(7).map((day) => day.dayOfWeek)).toEqual([
			7, 1, 2, 3, 4, 5, 6,
		]);
		expect(weekdays(6).map((day) => day.dayOfWeek)).toEqual([
			6, 7, 1, 2, 3, 4, 5,
		]);
	});
});

describe("moveDate", () => {
	const day = d("2026-03-31");

	it("moves by day, week, month and year", () => {
		expect(iso(moveDate(day, "ArrowRight", 1))).toBe("2026-04-01");
		expect(iso(moveDate(day, "ArrowLeft", 1))).toBe("2026-03-30");
		expect(iso(moveDate(day, "ArrowDown", 1))).toBe("2026-04-07");
		expect(iso(moveDate(day, "ArrowUp", 1))).toBe("2026-03-24");
		expect(iso(moveDate(day, "PageDown", 1))).toBe("2026-04-30");
		expect(iso(moveDate(day, "PageUp", 1))).toBe("2026-02-28");
		expect(iso(moveDate(day, "PageDown", 1, true))).toBe("2027-03-31");
		expect(iso(moveDate(d("2028-02-29"), "PageUp", 1, true))).toBe(
			"2027-02-28",
		);
	});

	it("goes to the start and end of the week", () => {
		// 2026-03-31 is a Tuesday.
		expect(iso(moveDate(day, "Home", 1))).toBe("2026-03-30");
		expect(iso(moveDate(day, "End", 1))).toBe("2026-04-05");
		expect(iso(moveDate(day, "Home", 7))).toBe("2026-03-29");
		expect(iso(moveDate(day, "End", 7))).toBe("2026-04-04");
	});

	it("ignores other keys", () => {
		expect(moveDate(day, "a", 1)).toBeUndefined();
	});
});

describe("range", () => {
	const min = d("2026-01-10");
	const max = d("2026-01-20");

	it("checks and clamps against optional bounds", () => {
		expect(isInRange(d("2026-01-10"), min, max)).toBe(true);
		expect(isInRange(d("2026-01-09"), min, max)).toBe(false);
		expect(isInRange(d("2026-01-21"), min, max)).toBe(false);
		expect(isInRange(d("1900-01-01"), undefined, undefined)).toBe(true);
		expect(iso(clampDate(d("2026-01-01"), min, max))).toBe("2026-01-10");
		expect(iso(clampDate(d("2026-02-01"), min, max))).toBe("2026-01-20");
		expect(iso(clampDate(d("2026-01-15"), min, max))).toBe("2026-01-15");
		expect(iso(clampDate(d("2026-01-15"), undefined, undefined))).toBe(
			"2026-01-15",
		);
	});
});

describe("dateOrder", () => {
	it("reads the order of the fields from the formatted sample date", () => {
		expect(SAMPLE_DATE.toString()).toBe("2033-11-22");
		expect(dateOrder("22.11.2033")).toEqual(["day", "month", "year"]);
		expect(dateOrder("11/22/2033")).toEqual(["month", "day", "year"]);
		expect(dateOrder("2033-11-22")).toEqual(["year", "month", "day"]);
		expect(dateOrder("2033年11月22日")).toEqual(["year", "month", "day"]);
	});

	it("falls back to ISO order when the sample cannot be read", () => {
		expect(dateOrder("٢٢/١١/٢٠٣٣")).toEqual(["year", "month", "day"]);
	});
});

describe("parseDate", () => {
	const dmy = ["day", "month", "year"] as const;
	const mdy = ["month", "day", "year"] as const;

	it("reads dates in the locale's order", () => {
		expect(iso(parseDate("24.12.2026", dmy))).toBe("2026-12-24");
		expect(iso(parseDate("1.2.2026", dmy))).toBe("2026-02-01");
		expect(iso(parseDate("12/24/2026", mdy))).toBe("2026-12-24");
		expect(iso(parseDate(" 24 12 2026 ", dmy))).toBe("2026-12-24");
	});

	it("reads two-digit years as this century", () => {
		expect(iso(parseDate("24.12.26", dmy))).toBe("2026-12-24");
	});

	it("always accepts ISO dates", () => {
		expect(iso(parseDate("2026-12-24", dmy))).toBe("2026-12-24");
		expect(iso(parseDate("2026-12-24", mdy))).toBe("2026-12-24");
	});

	it("rejects anything else", () => {
		for (const text of [
			"",
			"24.12",
			"31.02.2026",
			"24.13.2026",
			"x",
			"1.2.3.4",
		]) {
			expect(parseDate(text, dmy), text).toBeUndefined();
		}
	});
});

describe("the month and year views", () => {
	it("pages years in twelves", () => {
		expect(YEARS_PER_PAGE).toBe(12);
		expect(yearPageStart(2026)).toBe(2016);
		expect(yearPageStart(2028)).toBe(2028);
		expect(yearPageStart(2027)).toBe(2016);
	});

	it("moves by month in the month view, keeping the day where it can", () => {
		const date = d("2026-01-31");
		const move = (key: string) => iso(moveInGrid("months", date, key));
		expect(move("ArrowRight")).toBe("2026-02-28");
		expect(move("ArrowLeft")).toBe("2025-12-31");
		expect(move("ArrowDown")).toBe("2026-04-30");
		expect(move("ArrowUp")).toBe("2025-10-31");
		expect(move("Home")).toBe("2026-01-31");
		expect(move("End")).toBe("2026-12-31");
		expect(move("PageDown")).toBe("2027-01-31");
		expect(move("PageUp")).toBe("2025-01-31");
		expect(move("x")).toBeUndefined();
	});

	it("moves by year in the year view, within pages of twelve", () => {
		const date = d("2024-02-29");
		const move = (key: string) => iso(moveInGrid("years", date, key));
		expect(move("ArrowRight")).toBe("2025-02-28");
		expect(move("ArrowLeft")).toBe("2023-02-28");
		expect(move("ArrowDown")).toBe("2027-02-28");
		expect(move("ArrowUp")).toBe("2021-02-28");
		expect(move("Home")).toBe("2016-02-29");
		expect(move("End")).toBe("2027-02-28");
		expect(move("PageDown")).toBe("2036-02-29");
		expect(move("PageUp")).toBe("2012-02-29");
		expect(move("Enter")).toBeUndefined();
	});

	it("knows which months and years touch the bounds", () => {
		const min = d("2026-03-15");
		const max = d("2027-10-01");
		const ym = (text: string) => Temporal.PlainYearMonth.from(text);
		expect(isMonthInRange(ym("2026-02"), min, max)).toBe(false);
		expect(isMonthInRange(ym("2026-03"), min, max)).toBe(true);
		expect(isMonthInRange(ym("2027-10"), min, max)).toBe(true);
		expect(isMonthInRange(ym("2027-11"), min, max)).toBe(false);
		expect(isMonthInRange(ym("1990-01"), undefined, undefined)).toBe(true);
		expect(isYearInRange(2025, min, max)).toBe(false);
		expect(isYearInRange(2026, min, max)).toBe(true);
		expect(isYearInRange(2027, min, max)).toBe(true);
		expect(isYearInRange(2028, min, max)).toBe(false);
		expect(isYearInRange(1, undefined, undefined)).toBe(true);
	});
});
