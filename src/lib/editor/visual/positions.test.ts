import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { blocksOf, projectDocument } from "../bridge/projection.ts";
import { visualSchemaFor } from "../bridge/schema.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { agendaPositionAt, positionOf, textOffsetOf } from "./positions.ts";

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

describe("positions at the edges of the blocks", () => {
	it("maps a position before the first block to the first block's start", () => {
		const { doc, text, blocks } = setup("Body");
		expect(textOffsetOf(doc, text, blocks, 0)).toBe(0);
	});

	it("maps a position to the end of the text when there are no blocks for it", () => {
		const { doc, text } = setup("Body");
		expect(textOffsetOf(doc, text, [], 2)).toBe(text.length);
		expect(positionOf(doc, text, [], 2)).toBe(1);
	});

	it("maps an offset before the first block to that block's first position", () => {
		const { doc } = setup("Body");
		const blocks = [{ start: 2, end: 6, node: doc.child(0) }];
		expect(positionOf(doc, "xxBody", blocks, 0)).toBe(1);
	});

	it("falls back to the start of a block whose text is not in its source", () => {
		const sent = "```todo\n---\nstatus: open\n---\nSend\n```";
		const other = "```todo\n---\nstatus: open\n---\nOther\n```";
		expect(
			textOffsetOf(
				projectDocument(sent, registry),
				other,
				blocksOf(other, registry),
				3,
			),
		).toBe(2);
	});

	it("has no agenda position outside the document", () => {
		const { doc } = setup("## One");
		expect(agendaPositionAt(doc, -1)).toBeUndefined();
		expect(agendaPositionAt(doc, 1)).toBeUndefined();
	});
});

describe("positions of unclosed and unusual blocks", () => {
	it("maps a position in an unclosed typed block to its body, which ends the block", () => {
		const text = "```todo\nSend";
		const doc = projectDocument(text, registry);
		expect(textOffsetOf(doc, text, blocksOf(text, registry), 2)).toBe(9);
	});

	it("maps a position in a block whose body has no closing line break before its fence", () => {
		const schema = visualSchemaFor(registry).schema;
		const node = schema.nodes["block:todo"]?.create(
			{ frontMatter: null },
			schema.text("Send"),
		);
		const doc = schema.nodes.doc?.create(null, [node as never]);
		const text = "```todo\nSend\n```";
		expect(textOffsetOf(doc as never, text, blocksOf(text, registry), 2)).toBe(
			9,
		);
	});

	it("starts a heading's text at its first position when the source is not a heading", () => {
		const text = "Body";
		expect(
			positionOf(
				projectDocument("## Hi", registry),
				text,
				blocksOf(text, registry),
				1,
			),
		).toBe(2);
	});
});
