import { describe, expect, it } from "vitest";
import { type AgendaItem, agendaOf, findItem } from "./reading.ts";

const text = (value: string) => ({ type: "text", access: "public", value });
const heading = (title: string, access = "public") => ({
	type: "heading",
	depth: 2,
	access,
	children: [text(title)],
});
const protocol = (agenda: unknown, tree: unknown) =>
	agendaOf(
		{
			protocols: {
				readAgenda: async () => agenda,
				readTree: async () => tree,
			},
		} as never,
		"p",
	);
const entry = (position: number, title: string, internal = false) => ({
	...{ position, title, internal },
	anchor: `a-${position}`,
});

describe("the agenda", () => {
	it("is empty for a protocol that is gone", async () => {
		expect(await protocol(undefined, undefined)).toEqual([]);
		expect(await protocol([], undefined)).toEqual([]);
	});

	it("leaves out what changed between its two readings", async () => {
		const tree = {
			type: "root",
			children: [
				heading("One"),
				heading("New"),
				heading("Secret", "internal"),
				heading("Was public", "internal"),
			],
		};
		const agenda = [
			entry(0, "One"),
			entry(1, "Old"),
			entry(2, "", true),
			entry(3, "Was public"),
			entry(4, "Gone"),
		];
		expect(await protocol(agenda, tree)).toEqual([
			{
				...{ title: "One", publicTitle: "One", internal: false },
				...{ notes: "", anchor: "a-0" },
			},
			{
				...{ title: "Secret", publicTitle: "", internal: true },
				...{ notes: "", anchor: "a-2" },
			},
		]);
	});
});

describe("an item that was noted down", () => {
	const item = (anchor: string, publicTitle: string) =>
		({ anchor, publicTitle }) as AgendaItem;

	it("is found by its anchor and title, or by a title that is there once", () => {
		const items = [item("a", "One"), item("b", "Two"), item("c", "Two")];
		expect(findItem(items, { anchor: "c", title: "Two" })).toBe(items[2]);
		expect(findItem(items, { anchor: "x", title: "One" })).toBe(items[0]);
		expect(findItem(items, { anchor: "x", title: "Two" })).toBeUndefined();
	});

	it("is another one when only the anchor is the same", () => {
		const items = [item("a", "One"), item("internal-1", "")];
		expect(findItem(items, { anchor: "a", title: "Old" })).toBeUndefined();
		// Internal items have no title that could tell them apart.
		expect(
			findItem(items, { anchor: "internal-2", title: "" }),
		).toBeUndefined();
		expect(findItem(items, { anchor: "internal-1", title: "" })).toBe(items[1]);
	});
});
