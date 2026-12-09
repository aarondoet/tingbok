import { describe, expect, it } from "vitest";
import {
	blockText,
	blocksOf,
	blocksText,
	changedRange,
	projectDocument,
} from "./projection.ts";

describe("blocksOf", () => {
	it("gives one empty paragraph for an empty text, or one with only blank lines", () => {
		expect(blocksOf("")).toEqual([
			{ start: 0, end: 0, node: expect.anything() },
		]);
		const blank = blocksOf("\n\n");
		expect(blank).toHaveLength(1);
		expect(blank[0]).toMatchObject({ start: 2, end: 2 });
		expect(blank[0]?.node.type.name).toBe("paragraph");
		expect(blank[0]?.node.textContent).toBe("");
	});

	it("shows an ATX heading as a heading with its level and text", () => {
		const [block] = blocksOf("### Subheading");
		expect(block?.node.type.name).toBe("heading");
		expect(block?.node.attrs.level).toBe(3);
		expect(block?.node.textContent).toBe("Subheading");
	});

	it("keeps a heading without a space after its marker as a raw block", () => {
		const [block] = blocksOf("##");
		expect(block?.node.type.name).toBe("rawBlock");
		expect(block?.node.textContent).toBe("##");
	});

	it("keeps an ATX heading with its marker and a space but no text as an empty heading", () => {
		const [block] = blocksOf("## ");
		expect(block?.node.type.name).toBe("heading");
		expect(block?.node.textContent).toBe("");
	});

	it("shows a setext heading and a heading without a space as raw blocks", () => {
		const setext = blocksOf("Title\n=====");
		expect(setext[0]?.node.type.name).toBe("rawBlock");
		expect(setext[0]?.node.textContent).toBe("Title\n=====");
		const noSpace = blocksOf("#tag");
		expect(noSpace[0]?.node.type.name).toBe("paragraph");
	});

	it("shows paragraphs with their source and other blocks as raw blocks", () => {
		const blocks = blocksOf("Some *words*\n\n```\ncode\n```\n\n- item");
		expect(blocks.map((block) => block.node.type.name)).toEqual([
			"paragraph",
			"rawBlock",
			"rawBlock",
		]);
		expect(blocks[0]?.node.textContent).toBe("Some *words*");
		expect(blocks[1]?.node.textContent).toBe("```\ncode\n```");
		expect(blocks[2]).toMatchObject({ start: 28 });
	});
});

describe("projectDocument and blockText", () => {
	it("projects a text into one visual node per block", () => {
		const doc = projectDocument("# Title\n\nBody text");
		expect(doc.childCount).toBe(2);
		expect(doc.child(0).type.name).toBe("heading");
		expect(doc.child(1).type.name).toBe("paragraph");
	});

	it("writes a heading back with its marker and keeps other nodes as their text", () => {
		const doc = projectDocument("### Sub\n\nBody");
		expect(blockText(doc.child(0))).toBe("### Sub");
		expect(blockText(doc.child(1))).toBe("Body");
	});

	it("joins blocks with the blank-line separator", () => {
		const doc = projectDocument("# A\n\nB\n\nC");
		expect(blocksText(doc, 0, 3)).toBe("# A\n\nB\n\nC");
		expect(blocksText(doc, 1, 2)).toBe("B");
	});
});

describe("changedRange", () => {
	it("finds nothing changed between equal documents", () => {
		const doc = projectDocument("A\n\nB");
		expect(changedRange(doc, doc)).toEqual({ first: 2, oldEnd: 2, newEnd: 2 });
	});

	it("finds a replaced block between equal neighbours", () => {
		const before = projectDocument("A\n\nB\n\nC");
		const after = projectDocument("A\n\nX\n\nC");
		expect(changedRange(before, after)).toEqual({
			first: 1,
			oldEnd: 2,
			newEnd: 2,
		});
	});

	it("finds an inserted block at the end, and a removed block", () => {
		const before = projectDocument("A\n\nB");
		const grown = projectDocument("A\n\nB\n\nC");
		expect(changedRange(before, grown)).toEqual({
			first: 2,
			oldEnd: 2,
			newEnd: 3,
		});
		expect(changedRange(grown, before)).toEqual({
			first: 2,
			oldEnd: 3,
			newEnd: 2,
		});
	});
});
