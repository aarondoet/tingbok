import { safeParse } from "valibot";
import { describe, expect, it } from "vitest";
import {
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
