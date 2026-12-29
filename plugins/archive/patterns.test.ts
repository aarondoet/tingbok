import { describe, expect, it } from "vitest";
import { fill, isPattern, nameOf, pathOf, valuesOf } from "./patterns.ts";

const values = valuesOf({
	type: "Board",
	date: "2027-01-05",
	slug: "bd-2027-01-05",
});

describe("a pattern", () => {
	it("knows its placeholders", () => {
		expect(
			[
				"",
				"Minutes",
				"{type}/{year}/{month}",
				"{date} {protocol}",
				"{Type}",
				"{}",
				"{type",
				"type}",
				"{{type}}",
			].map(isPattern),
		).toEqual([true, true, true, true, false, false, false, false, false]);
	});

	it("is filled in with what is known of a protocol", () => {
		expect(fill(" {type} {year} {month} {date} {protocol} ", values)).toBe(
			"Board 2027 01 2027-01-05 bd-2027-01-05",
		);
	});
});

describe("a path", () => {
	const path = (folder: string, file: string, type = "Board") =>
		pathOf({ folder, file }, { ...values, type });

	it("has the folders of the pattern, and none of a value", () => {
		expect(path("{type}/{year}", "{date} {type}")).toBe(
			"Board/2027/2027-01-05 Board",
		);
		expect(path("", "{type}", "Board/Club")).toBe("Board-Club");
		expect(path("/{type}//Minutes/", "{date}", "../..")).toBe(
			"-/Minutes/2027-01-05",
		);
		expect(path("../{type}/.", "{date}")).toBe("Board/2027-01-05");
	});

	it("falls back to the name of the protocol", () => {
		expect(path("", "{type}", " ... ")).toBe("bd-2027-01-05");
	});
});

it("makes names that every file system takes", () => {
	expect(nameOf('a:b*c?"d"<e>|f\\g\u0007')).toBe("a-b-c-d-e-f-g-");
	expect(nameOf(" .hidden. ")).toBe("hidden");
	const long = nameOf("ä".repeat(150));
	expect(long).toBe("ä".repeat(100));
	expect(Buffer.byteLength(nameOf("😀".repeat(80)))).toBe(200);
});
