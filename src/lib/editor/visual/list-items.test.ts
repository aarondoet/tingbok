import { describe, expect, it } from "vitest";
import {
	listItemMark,
	markedItemScopes,
	setListItemMarks,
} from "./list-items.ts";

describe("listItemMark", () => {
	it("reads an item without the flag as unmarked", () => {
		expect(listItemMark("- Budget", 2)).toEqual({
			flagged: false,
			inherited: false,
		});
	});

	it("reads the flag of the item's brace group", () => {
		expect(listItemMark("- Call Max {internal}", 4)).toEqual({
			flagged: true,
			inherited: false,
		});
		expect(listItemMark('- Call Max {internal title="Complaint"}', 4)).toEqual({
			flagged: true,
			inherited: false,
		});
	});

	it("finds the item of a caret on a continuation line", () => {
		expect(listItemMark("- Call Max {internal}\n  more text", 22)).toEqual({
			flagged: true,
			inherited: false,
		});
	});

	it("reads a task line and an ordered item", () => {
		expect(listItemMark("- [ ] Prepare {#T-31}", 0)?.flagged).toBe(false);
		expect(listItemMark("1. Vote {internal}", 3)?.flagged).toBe(true);
	});

	it("reports an item inside a marked item as inherited", () => {
		const source = "- Outer {internal}\n  - Inner";
		expect(listItemMark(source, source.length)).toEqual({
			flagged: false,
			inherited: true,
		});
	});

	it("does not report a sibling after a marked item as inherited", () => {
		const source = "- Outer {internal}\n- Next";
		expect(listItemMark(source, source.length)).toEqual({
			flagged: false,
			inherited: false,
		});
	});

	it("does not report an item after a plain line as inherited", () => {
		const source = "- Outer {internal}\nLazy text\n  - Inner";
		expect(listItemMark(source, source.length)).toEqual({
			flagged: false,
			inherited: false,
		});
	});

	it("is undefined when no list item is at or above the offset", () => {
		expect(listItemMark("Paragraph\n- Later", 3)).toBeUndefined();
		expect(listItemMark("", 0)).toBeUndefined();
	});

	it("reads a blank line between items as part of the item above it", () => {
		const source = "- Outer {internal}\n\n  - Inner";
		expect(listItemMark(source, source.length)?.inherited).toBe(true);
	});
});

describe("setListItemMarks", () => {
	it("adds the flag to the item at the caret", () => {
		expect(setListItemMarks("- Budget\n- Other", 2, 2, true)).toBe(
			"- Budget {internal}\n- Other",
		);
	});

	it("keeps the other braces of the item and removes only the flag", () => {
		expect(
			setListItemMarks('- Call {internal title="Complaint"}', 0, 0, false),
		).toBe('- Call {title="Complaint"}');
		expect(setListItemMarks("- Prepare {#T-31}", 0, 0, true)).toBe(
			"- Prepare {#T-31 internal}",
		);
	});

	it("removes the brace group when the flag was its only word", () => {
		expect(setListItemMarks("- Budget {internal}", 0, 0, false)).toBe(
			"- Budget",
		);
	});

	it("marks every top-level item the selection touches, not the nested ones", () => {
		const source = "- A\n  - A1\n- B\n- C";
		expect(setListItemMarks(source, 0, source.length, true)).toBe(
			"- A {internal}\n  - A1\n- B {internal}\n- C {internal}",
		);
	});

	it("leaves an item inside a marked item alone", () => {
		const source = "- Outer {internal}\n  - Inner";
		expect(setListItemMarks(source, source.length, source.length, true)).toBe(
			source,
		);
	});

	it("returns the source unchanged when the item already has the wanted state", () => {
		expect(setListItemMarks("- Budget {internal}", 0, 0, true)).toBe(
			"- Budget {internal}",
		);
	});

	it("passes over the blank lines between items", () => {
		expect(setListItemMarks("- A\n\n- B", 0, 9, true)).toBe(
			"- A {internal}\n\n- B {internal}",
		);
	});

	it("is undefined when there is no item in the range", () => {
		expect(setListItemMarks("Paragraph", 0, 9, true)).toBeUndefined();
	});
});

describe("markedItemScopes", () => {
	it("returns the lines of each marked item and its children", () => {
		const source = "- A {internal}\n  - A1\n- B\n- C {internal}\n  continued";
		expect(markedItemScopes(source)).toEqual([
			{ start: 0, end: 21 },
			{ start: 26, end: source.length },
		]);
	});

	it("does not end a scope at a blank line inside it", () => {
		const source = "- A {internal}\n\n  - A1\n- B";
		expect(markedItemScopes(source)).toEqual([{ start: 0, end: 22 }]);
	});

	it("is empty when no item is marked", () => {
		expect(markedItemScopes("- A\n- B")).toEqual([]);
	});
});
