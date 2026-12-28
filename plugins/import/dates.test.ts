import { expect, it } from "vitest";
import { dayOf, readDate, writeDate } from "./dates.ts";

it("reads a day, with a time when there is one, and writes it back", () => {
	for (const [written, back] of [
		["2026-01-05", "2026-01-05"],
		["2026-01-05 18:30", "2026-01-05 18:30"],
		["2026-01-05T18:30:00", "2026-01-05 18:30"],
	]) {
		const date = readDate(written)!;
		expect(writeDate(date)).toBe(back);
		expect(dayOf(date).toString()).toBe("2026-01-05");
	}
});

it("reads nothing else", () => {
	for (const value of ["2026-02-30", "5 January", "", 20260105, undefined]) {
		expect(readDate(value)).toBeUndefined();
	}
});
