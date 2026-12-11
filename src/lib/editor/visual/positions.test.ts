import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { blocksOf, projectDocument } from "../bridge/projection.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { positionOf, textOffsetOf } from "./positions.ts";

const registry = createSyntaxRegistry([
	{
		pluginId: "test:todos",
		contribution: {
			lang: "todo",
			bare: "markdown",
			body: "markdown",
			schema: v.object({ status: v.optional(v.string(), "open") }),
		},
	},
]);

/** The document, its blocks and the text they came from. */
function setup(text: string) {
	return {
		text,
		doc: projectDocument(text, registry),
		blocks: blocksOf(text, registry),
	};
}

/** Every position inside the content of the document's blocks. */
function contentPositions(doc: ReturnType<typeof projectDocument>): number[] {
	const positions: number[] = [];
	let start = 0;
	for (let index = 0; index < doc.childCount; index += 1) {
		const node = doc.child(index);
		for (let inside = 0; inside <= node.content.size; inside += 1) {
			positions.push(start + 1 + inside);
		}
		start += node.nodeSize;
	}
	return positions;
}

describe("positions", () => {
	it("maps a paragraph's positions to its text offsets", () => {
		const { text, doc, blocks } = setup("Hello");
		expect(textOffsetOf(doc, text, blocks, 1)).toBe(0);
		expect(textOffsetOf(doc, text, blocks, 3)).toBe(2);
		expect(positionOf(doc, text, blocks, 2)).toBe(3);
	});

	it("starts a heading's content after its marker", () => {
		const { text, doc, blocks } = setup("## Title");
		expect(textOffsetOf(doc, text, blocks, 1)).toBe(3);
		expect(positionOf(doc, text, blocks, 3)).toBe(1);
		expect(positionOf(doc, text, blocks, 0)).toBe(1);
	});

	it("starts a block of a registered type at its body", () => {
		const { text, doc, blocks } = setup(
			"```todo\n---\nstatus: open\n---\nBody\n```",
		);
		const position = positionOf(doc, text, blocks, text.indexOf("Body"));
		expect(textOffsetOf(doc, text, blocks, position)).toBe(
			text.indexOf("Body"),
		);
	});

	it("maps a block with no body to the place before its closing fence", () => {
		const { text, doc, blocks } = setup("```todo\n```");
		expect(textOffsetOf(doc, text, blocks, 1)).toBe(text.lastIndexOf("```"));
	});

	it("maps the positions of every block back to the same offset", () => {
		const { text, doc, blocks } = setup(
			"## One\n\nBody\n\n- item\n\n```todo\n---\nstatus: open\n---\nBody\n```\n\n## Two",
		);
		for (const position of contentPositions(doc)) {
			const offset = textOffsetOf(doc, text, blocks, position);
			expect(positionOf(doc, text, blocks, offset)).toBe(position);
		}
	});

	it("clamps an offset before the first block to its start", () => {
		const { text, doc, blocks } = setup("Hello");
		expect(positionOf(doc, text, blocks, 0)).toBe(1);
	});

	it("maps an empty text to its only position", () => {
		const { text, doc, blocks } = setup("");
		expect(textOffsetOf(doc, text, blocks, 1)).toBe(0);
	});
});
