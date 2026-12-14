import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { attendance, attendeeEntry, CLOCK_TIME, PERSON_ID } from "./schema.ts";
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
