import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { attendeeEntry, CLOCK_TIME, PERSON_ID } from "./entry.ts";
import { attendance } from "./schema.ts";
import * as v from "valibot";

vi.mock("./i18n.gen.js", () => ({
	m: { title: () => "", description: () => "" },
}));

describe("the attendance table", () => {
	it("keys a row by protocol and position, and indexes the person", () => {
		const config = getTableConfig(attendance);
		expect(config.schema).toBe("plugin_builtin_attendance");
		expect(config.primaryKeys[0]?.columns.map((column) => column.name)).toEqual(
			["protocol_id", "position"],
		);
		expect(config.indexes.map((index) => index.config.name)).toEqual([
			"attendance_person_id",
		]);
	});
});

describe("the attendee entry schema", () => {
	it("accepts a handle, a person, and a guest with or without an id", () => {
		for (const value of [
			"anna",
			{ person: "anna", from: "18:30", until: "20:00", role: "chair" },
			{ person: "P-7" },
			{ guest: "Max Mustermann" },
			{ guest: "Max", id: "P-12", role: "visitor" },
		]) {
			expect(v.safeParse(attendeeEntry, value).success).toBe(true);
		}
	});

	it("refuses a malformed time, an unknown id form and an empty name", () => {
		expect(
			v.safeParse(attendeeEntry, { person: "anna", from: "6pm" }).success,
		).toBe(false);
		expect(
			v.safeParse(attendeeEntry, { guest: "Max", id: "X-1" }).success,
		).toBe(false);
		expect(v.safeParse(attendeeEntry, { guest: "   " }).success).toBe(false);
		expect(v.safeParse(attendeeEntry, 7).success).toBe(false);
		expect(CLOCK_TIME.test("23:59")).toBe(true);
		expect(PERSON_ID.test("P-1")).toBe(true);
	});
});

describe("weights and proxies in an attendee entry", () => {
	const valid = (entry: unknown) => v.safeParse(attendeeEntry, entry).success;

	it("accepts a person's weight and anyone's proxies", () => {
		expect(
			valid({ person: "anna", weight: 125, proxyFor: ["ben", "P-4"] }),
		).toBe(true);
		expect(valid({ guest: "Max", id: "P-9", proxyFor: ["ben"] })).toBe(true);
	});

	it("ignores a weight on a guest, and refuses a weight that is not a whole number from 1 to 1,000,000 and an empty proxy list", () => {
		expect(valid({ guest: "Max", weight: 2 })).toBe(true);
		expect(v.parse(attendeeEntry, { guest: "Max", weight: 2 })).toEqual({
			guest: "Max",
		});
		for (const weight of [0, 1.5, 1_000_001]) {
			expect(valid({ person: "anna", weight })).toBe(false);
		}
		expect(valid({ person: "anna", proxyFor: [] })).toBe(false);
		expect(valid({ person: "anna", proxyFor: [""] })).toBe(false);
	});
});
