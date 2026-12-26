import { safeParse } from "valibot";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import {
	explicitReminder,
	isReminder,
	listOf,
	parseDate,
	todoBlock,
	todosBlock,
} from "./block.ts";

describe("the fields of a todo", () => {
	it("accepts every field, and none", () => {
		expect(safeParse(todoBlock, {}).success).toBe(true);
		expect(
			safeParse(todoBlock, {
				id: "T-1",
				status: "waiting",
				start: "2026-12-01",
				due: "2026-12-24",
				since: "2026-12-02",
				assignees: ["anna", "ben"],
				waiting: "vendor reply",
				remind: "+10h",
				tags: ["money"],
			}).success,
		).toBe(true);
	});

	it.each([
		["a status list", { status: ["open"] }],
		["an unknown status", { status: "done" }],
		["an impossible date", { due: "2026-02-30" }],
		["a date in another form", { start: "1.12.2026" }],
		["an assignee twice", { assignees: ["anna", "@Anna"] }],
		["a reminder in words", { remind: "tomorrow" }],
		["an ID of another namespace", { id: "M-1" }],
	])("refuses %s", (_name, value) => {
		expect(safeParse(todoBlock, value).success).toBe(false);
	});

	it("reads lists from YAML and from a task line's text", () => {
		expect(listOf(["a", " b ", "a"])).toEqual(["a", "b"]);
		expect(listOf("a, b,,a")).toEqual(["a", "b"]);
		expect(listOf(undefined)).toEqual([]);
	});

	it("knows real dates and the two reminder forms", () => {
		expect(parseDate("2026-12-24")?.day).toBe(24);
		expect(parseDate("2026-13-01")).toBeUndefined();
		expect(parseDate(20261224)).toBeUndefined();
		expect(isReminder("+2w")).toBe(true);
		expect(isReminder("2026-12-24")).toBe(true);
		expect(isReminder("2026-12-24 18:00")).toBe(true);
		expect(isReminder("2026-12-24 25:00")).toBe(false);
		expect(isReminder("+2y")).toBe(false);
	});
});

describe("the fixed time of a relative reminder", () => {
	const from = Temporal.Instant.from("2026-03-28T17:00:00Z");
	const at = (value: unknown) => explicitReminder(value, from, "Europe/Berlin");

	it("adds the offset in the protocol's zone, also across a change of the clocks", () => {
		expect(at("+30m")).toBe("2026-03-28 18:30");
		// The clocks go forward in the night: a day keeps the time of day, 24 hours do not.
		expect(at("+1d")).toBe("2026-03-29 18:00");
		expect(at("+24h")).toBe("2026-03-29 19:00");
		expect(at("+2w")).toBe("2026-04-11 18:00");
	});

	it("is nothing for any other value", () => {
		for (const value of ["2026-12-24", "+2y", "", undefined, 10]) {
			expect(at(value)).toBeUndefined();
		}
	});
});

describe("the filter of a todos block", () => {
	it("takes one value or a list for every key", () => {
		const one = safeParse(todosBlock, {
			status: "open",
			assignee: ["anna"],
			tag: "money",
			type: "BM",
		});
		expect(one.output).toEqual({
			status: ["open"],
			assignee: ["anna"],
			tag: ["money"],
			type: ["BM"],
		});
		expect(safeParse(todosBlock, { status: "done" }).success).toBe(false);
	});
});
