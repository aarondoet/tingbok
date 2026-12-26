import { describe, expect, it } from "vitest";
import type { PreviewBlock } from "#lib/editor/preview/render.ts";
import { outlineOf } from "./outline.ts";

const heading = (level: number, title: string): PreviewBlock => ({
	kind: "heading",
	start: 0,
	end: 0,
	level,
	title,
});
const nodesOf = (text: string) =>
	[{ type: "text", value: text }] as unknown as Extract<
		PreviewBlock,
		{ kind: "html" }
	>["nodes"];
const html = (text: string): PreviewBlock => ({
	kind: "html",
	start: 0,
	end: 0,
	nodes: nodesOf(text),
});

describe("the outline of a protocol", () => {
	it("nests subheadings in their agenda item and closes a section at a heading of its level", () => {
		const outline = outlineOf(
			[
				html("intro"),
				heading(2, "Welcome"),
				html("hello"),
				heading(3, "Sub"),
				html("detail"),
				heading(2, "Minutes"),
				html("notes"),
			],
			{ planned: false },
		);
		expect(outline).toEqual([
			{ kind: "html", nodes: nodesOf("intro") },
			{
				kind: "section",
				level: 2,
				title: "Welcome",
				open: true,
				items: [
					{ kind: "html", nodes: nodesOf("hello") },
					{
						kind: "section",
						level: 3,
						title: "Sub",
						open: true,
						items: [{ kind: "html", nodes: nodesOf("detail") }],
					},
				],
			},
			{
				kind: "section",
				level: 2,
				title: "Minutes",
				open: true,
				items: [{ kind: "html", nodes: nodesOf("notes") }],
			},
		]);
	});

	it("closes agenda items when the protocol is planned, but not their subheadings", () => {
		const outline = outlineOf([heading(2, "Welcome"), heading(3, "Sub")], {
			planned: true,
		});
		expect(outline[0]).toMatchObject({ kind: "section", open: false });
		expect(outline[0]).toMatchObject({
			items: [{ kind: "section", level: 3, open: true }],
		});
	});

	it("keeps headings outside levels 2 to 4 as plain headings and fences as source", () => {
		const outline = outlineOf(
			[
				heading(1, "Title"),
				{
					kind: "block",
					start: 0,
					end: 0,
					lang: "todo",
					source: "```todo\nx\n```",
					attributes: {},
					body: "x",
				},
				{ kind: "hidden", start: 0, end: 0 },
			],
			{ planned: false },
		);
		expect(outline).toEqual([
			{ kind: "heading", level: 1, title: "Title" },
			{ kind: "source", source: "```todo\nx\n```" },
		]);
	});

	it("keeps the anchor of an agenda item, which names it to plugins", () => {
		const [section] = outlineOf(
			[{ ...heading(2, "Welcome"), anchor: "welcome" } as PreviewBlock],
			{ planned: false },
		);
		expect(section).toMatchObject({ kind: "section", anchor: "welcome" });
	});
});
