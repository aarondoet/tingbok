import { describe, expect, it } from "vitest";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import {
	collapsedIndices,
	foldableStarts,
	previewRows,
	shownText,
} from "./rows.ts";

const registry = createSyntaxRegistry([]);

const TEXT = [
	"# Title",
	"",
	"## One",
	"",
	"Line of one",
	"",
	"### Sub",
	"",
	"Inside sub",
	"",
	"## Two",
	"",
	"Line of two",
	"",
].join("\n");

describe("previewRows", () => {
	it("shows every block, expanded, when nothing is collapsed", () => {
		const rows = previewRows(TEXT, registry, new Set());
		expect(rows.some((row) => row.hidden)).toBe(false);
		expect(rows.some((row) => row.collapsed)).toBe(false);
	});

	it("hides the section of a collapsed agenda item, subheadings included", () => {
		// Blocks: 0 title, 1 ## One, 2 paragraph, 3 ### Sub, 4 paragraph, 5 ## Two, 6 paragraph.
		const rows = previewRows(TEXT, registry, new Set([1]));
		expect(rows.map((row) => row.hidden)).toEqual([
			false,
			false,
			true,
			true,
			true,
			false,
			false,
		]);
		expect(rows[1]).toMatchObject({ foldable: true, collapsed: true });
		expect(rows[1]?.summary).toMatchObject({ subheadings: 1, lines: 2 });
	});

	it("keeps a subheading's own state, hidden inside a collapsed agenda item", () => {
		const rows = previewRows(TEXT, registry, new Set([1, 3]));
		expect(rows[3]).toMatchObject({ collapsed: true, hidden: true });
		expect(rows[5]?.hidden).toBe(false);
	});

	it("does not make the title collapsible", () => {
		const rows = previewRows(TEXT, registry, new Set([0]));
		expect(rows[0]).toMatchObject({ foldable: false, collapsed: false });
		expect(rows.some((row) => row.hidden)).toBe(false);
	});

	it("gives no summary to an expanded heading", () => {
		const rows = previewRows(TEXT, registry, new Set());
		expect(rows[1]?.summary).toBeUndefined();
	});

	it("returns no rows for an empty text", () => {
		expect(previewRows("", registry, new Set())).toEqual([]);
	});
});

describe("collapsedIndices", () => {
	it("maps the collapsed heading starts of the editing panes to block indices", () => {
		const start = TEXT.indexOf("## One");
		expect(collapsedIndices(TEXT, registry, [start])).toEqual(new Set([1]));
		expect(collapsedIndices(TEXT, registry, [4])).toEqual(new Set());
	});
});

describe("shownText", () => {
	it("shows the text itself, or its public version for View as public", () => {
		const text = "## Plan\n\nOpen\n\n## Secret {internal}\n\nHIDDEN\n";
		expect(shownText(text, false)).toBe(text);
		expect(shownText(text, true)).not.toContain("HIDDEN");
	});
});

describe("foldableStarts", () => {
	it("lists the agenda items and subheadings, not the title", () => {
		expect(foldableStarts(TEXT, registry)).toEqual([
			TEXT.indexOf("## One"),
			TEXT.indexOf("### Sub"),
			TEXT.indexOf("## Two"),
		]);
	});
});
