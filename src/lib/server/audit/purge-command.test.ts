import { describe, expect, it } from "vitest";
import { purgeAge } from "./purge-command.ts";

describe("purgeAge", () => {
	it("takes the age from the option, in either form", () => {
		expect(purgeAge(["--older-than-days", "30"], undefined)).toEqual({
			days: 30,
		});
		expect(purgeAge(["--older-than-days=7"], 365)).toEqual({ days: 7 });
	});

	it("falls back to the retention setting", () => {
		expect(purgeAge([], 365)).toEqual({ days: 365 });
	});

	it("refuses to guess without either", () => {
		expect(purgeAge([], undefined)).toEqual({
			error:
				"Give the age with --older-than-days N, or set AUDIT_RETENTION_DAYS",
		});
	});

	it("rejects an invalid age and unknown options", () => {
		for (const value of ["0", "-3", "a month", "1.5"]) {
			expect(purgeAge([`--older-than-days=${value}`], 30)).toEqual({
				error: "--older-than-days must be a whole number of days (1 or more)",
			});
		}
		expect(purgeAge(["--everything"], 30)).toMatchObject({
			error: expect.stringContaining("--everything"),
		});
	});
});
