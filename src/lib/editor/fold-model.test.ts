import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { blocksOf } from "./bridge/projection.ts";
import {
	foldableIndices,
	headingLevel,
	hiddenBlocks,
	isFoldable,
	sectionEnd,
	startCollapsed,
	visibleOwner,
	summaryOf,
} from "./fold-model.ts";

const registry = createSyntaxRegistry([
	{
		pluginId: "test:todos",
		contribution: {
			lang: "todo",
			bare: "markdown",
			body: "markdown",
			schema: v.object({}),
			insert: {
				label: "todo_label" as never,
				icon: "check",
				order: 1,
			},
		},
	},
]);

/** The top-level blocks of a text, as the projection gives them. */
const blocks = (text: string) => blocksOf(text, registry);

/**
 * Nine blocks: 0 H1, 1 H2 (Welcome), 2 paragraph, 3 H3 (Details), 4 paragraph, 5 H4 (Deep),
 * 6 paragraph, 7 H2 (Decisions), 8 paragraph.
 */
const DOC = [
	"# Protocol",
	"",
	"## Welcome",
	"",
	"Hello",
	"",
	"### Details",
	"",
	"Some detail",
	"",
	"#### Deep",
	"",
	"Deep text",
	"",
	"## Decisions",
	"",
	"Decided",
].join("\n");

describe("heading levels", () => {
	it("reads the level of a heading and nothing for other blocks", () => {
		expect(blocks(DOC).map(headingLevel)).toEqual([
			1,
			2,
			undefined,
			3,
			undefined,
			4,
			undefined,
			2,
			undefined,
		]);
	});

	it("folds agenda items and their subheadings only", () => {
		expect(
			[1, 2, 3, 4, 5, undefined].map((level) => isFoldable(level)),
		).toEqual([false, true, true, true, false, false]);
		expect(foldableIndices(blocks(DOC))).toEqual([1, 3, 5, 7]);
	});
});

describe("sections", () => {
	it("ends a section at the next heading of the same or a higher level", () => {
		const all = blocks(DOC);
		expect(sectionEnd(all, 1)).toBe(7); // ## Welcome runs up to ## Decisions
		expect(sectionEnd(all, 3)).toBe(7); // ### Details runs up to ## Decisions
		expect(sectionEnd(all, 5)).toBe(7); // #### Deep runs up to ## Decisions
		expect(sectionEnd(all, 7)).toBe(all.length); // the last section runs to the end
		expect(sectionEnd(all, 0)).toBe(all.length); // the title runs to the end
	});

	it("gives a block that is not a heading the end of the document", () => {
		expect(sectionEnd(blocks(DOC), 2)).toBe(blocks(DOC).length);
	});

	it("hides the whole section of a collapsed agenda item, subheadings included", () => {
		expect(hiddenBlocks(blocks(DOC), new Set([1]))).toEqual([
			false,
			false,
			true,
			true,
			true,
			true,
			true,
			false,
			false,
		]);
	});

	it("keeps a subheading's own state when its agenda item is collapsed and expanded", () => {
		const all = blocks(DOC);
		// Both collapsed: the agenda item hides the same blocks as on its own.
		expect(hiddenBlocks(all, new Set([1, 5]))).toEqual(
			hiddenBlocks(all, new Set([1])),
		);
		// Expanding the agenda item shows the subheading, which is still collapsed.
		expect(hiddenBlocks(all, new Set([5]))).toEqual([
			false,
			false,
			false,
			false,
			false,
			false,
			true,
			false,
			false,
		]);
	});

	it("hides nothing for a collapsed heading that cannot fold, or for a paragraph", () => {
		expect(hiddenBlocks(blocks(DOC), new Set([0, 2]))).toEqual(
			blocks(DOC).map(() => false),
		);
	});

	it("hides a subheading's section only", () => {
		expect(hiddenBlocks(blocks(DOC), new Set([3]))).toEqual([
			false,
			false,
			false,
			false,
			true,
			true,
			true,
			false,
			false,
		]);
	});
});

describe("summaries", () => {
	it("counts the hidden subheadings, the non-blank lines and the registered types", () => {
		const text = [
			"## Agenda item",
			"",
			"Intro",
			"",
			"### Sub",
			"",
			"Point",
			"",
			"```todo",
			"Write the minutes",
			"```",
			"",
			"## Next",
		].join("\n");
		expect(summaryOf(text, blocks(text), 0)).toEqual({
			subheadings: 1,
			lines: 5,
			types: [{ lang: "todo", count: 1 }],
			internal: false,
		});
	});

	it("is empty for a heading with nothing under it", () => {
		const text = "## Empty\n\n## Next";
		expect(summaryOf(text, blocks(text), 0)).toEqual({
			subheadings: 0,
			lines: 0,
			types: [],
			internal: false,
		});
	});

	it("reports internal parts inside the section", () => {
		const text = "## Item\n\n### Part {internal}\n\nSecret";
		const summary = summaryOf(text, blocks(text), 0);
		expect(summary.internal).toBe(true);
		expect(summary.subheadings).toBe(1);
	});
});

describe("the planned default", () => {
	it("collapses every agenda item of a planned protocol, and nothing else", () => {
		expect(startCollapsed("planned", blocks(DOC))).toEqual([1, 7]);
	});

	it("starts every other status expanded", () => {
		for (const status of ["in-progress", "draft", "published"]) {
			expect(startCollapsed(status, blocks(DOC))).toEqual([]);
		}
	});
});

describe("the owner of a hidden block", () => {
	it("is the visible collapsed heading whose section holds the block", () => {
		const all = blocks(DOC);
		const collapsed = new Set([1, 3]);
		const hidden = hiddenBlocks(all, collapsed);
		// Block 2 (under ## Welcome, before ### Details) is owned by Welcome.
		expect(visibleOwner(all, hidden, collapsed, 2)).toBe(1);
		// Block 4 is hidden by Welcome, so Welcome owns it; Details is hidden too.
		expect(visibleOwner(all, hidden, collapsed, 4)).toBe(1);
	});

	it("is none for a block that no collapsed heading hides", () => {
		const all = blocks(DOC);
		const collapsed = new Set([3]);
		const hidden = hiddenBlocks(all, collapsed);
		expect(visibleOwner(all, hidden, collapsed, 2)).toBeUndefined();
		expect(visibleOwner(all, hidden, collapsed, 0)).toBeUndefined();
	});
});
