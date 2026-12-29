import { describe, expect, it } from "vitest";
import {
	CHUNK,
	portionsOf,
	startsIn,
	startsRequest,
	suggestionRequest,
} from "./prompts.ts";

describe("portions", () => {
	it("hold as much as fits, and one longer text alone", () => {
		const texts = [CHUNK - 10, 10, 1, CHUNK + 5, 3].map((length) => ({
			text: "x".repeat(length),
		}));
		expect(
			portionsOf(texts).map((portion) =>
				portion.map(({ text }) => text.length),
			),
		).toEqual([[CHUNK - 10, 10], [1], [CHUNK + 5], [3]]);
		expect(portionsOf([])).toEqual([]);
	});
});

describe("the request for a text", () => {
	const base = {
		title: "Budget",
		notes: "",
		instructions: "",
		number: 1,
		count: 1,
	};

	it("holds the notes, the fixed rules and a default style", () => {
		const [system, user] = suggestionRequest({ ...base, notes: "Said." });
		expect(system!.content).toContain("Add nothing that was not said");
		expect(system!.content).toContain("short, neutral minutes");
		expect(user!.content).toMatch(
			/^Title of the agenda item: Budget\n\nNotes:\nSaid\.\n\nNow write .+ Do not translate it\.$/,
		);
	});

	it("puts wishes after the rules, and says which portion this is", () => {
		const [system, user] = suggestionRequest({
			...base,
			notes: "n".repeat(5000),
			transcript: "Hello.",
			instructions: "Only results.",
			number: 2,
			count: 3,
		});
		expect(system!.content).toMatch(/guess nothing[^]*Only results\.$/);
		expect(system!.content).not.toContain("short, neutral");
		expect(user!.content).toContain("portion 2 of 3");
		expect(user!.content).toContain(`${"n".repeat(4000)}\n\nTranscript`);
		expect(user!.content).toMatch(/Hello\.\n\nNow write .+$/);
	});

	it("leaves out notes that are not there", () => {
		const [, user] = suggestionRequest({ ...base, transcript: "Hello." });
		expect(user!.content).not.toContain("Notes");
	});
});

describe("where the items begin", () => {
	it("is asked with numbers", () => {
		const passages = [{ number: 7, text: "So, the budget." }];
		const titles = ["Welcome", "Budget"];
		const [, first] = startsRequest({ titles, passages });
		expect(first!.content).toBe(
			"Agenda:\n1. Welcome\n2. Budget\n\nNo item has begun before this excerpt.\n\nExcerpt:\n[7] So, the budget.",
		);
		const [, later] = startsRequest({ titles, passages, current: 1 });
		expect(later!.content).toContain("the meeting was at item 1.");
	});

	const known = { items: 3, passages: [4, 5, 6] };
	it.each([
		['{"starts":[{"item":2,"passage":5}]}', [[2, 5]]],
		['Sure!\n```json\n{"starts":[{"item":1,"passage":4}]}\n```', [[1, 4]]],
		[
			'<think>{"starts":[]}</think>{"starts":[{"item":3,"passage":6}]}',
			[[3, 6]],
		],
		// Unknown items and passages, and a second start of the same item, count for nothing.
		[
			'{"starts":[{"item":0,"passage":4},{"item":4,"passage":4},{"item":1.5,"passage":4},{"item":1,"passage":9},{"item":1,"passage":5},{"item":1,"passage":6}]}',
			[[1, 5]],
		],
		['{"starts":"none"}', []],
		["{broken}", []],
		["I do not know.", []],
	])("is read from %j", (answer, expected) => {
		expect([...startsIn(answer, known)]).toEqual(expected);
	});
});
