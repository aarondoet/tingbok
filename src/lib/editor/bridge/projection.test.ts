import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { CORE_REGISTRY, visualSchemaFor } from "./schema.ts";
import {
	blockText,
	blocksOf,
	blocksText,
	changedRange,
	projectDocument,
	typeBlockText,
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

describe("typed and internal blocks", () => {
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

	/** The text of the node that the projection makes for the first block. */
	function firstNode(text: string, reg = registry) {
		return projectDocument(text, reg).child(0);
	}

	it("gives a registered block type its own node, with its front matter as an attribute", () => {
		const node = firstNode(
			"```todo\n---\nstatus: open\n---\nSend minutes\n```",
		);
		expect(node.type.name).toBe("block:todo");
		expect(node.attrs.frontMatter).toBe("status: open\n");
		expect(node.textContent).toBe("Send minutes\n");
	});

	it("keeps a block of an unregistered type as a raw block", () => {
		expect(firstNode("```unknown\nbody\n```", registry).type.name).toBe(
			"rawBlock",
		);
	});

	it("shows an unreadable front matter as a raw block", () => {
		const node = firstNode("```todo\n---\nstatus: open\n```", registry);
		expect(node.type.name).toBe("rawBlock");
	});

	it("gives a block without front matter a null front matter", () => {
		const node = firstNode("```todo\nJust a body\n```", registry);
		expect(node.attrs.frontMatter).toBeNull();
		expect(node.textContent).toBe("Just a body\n");
	});

	it("gives the core internal fence its own node and marks it as its own mark", () => {
		const node = firstNode("```internal\n---\ntitle: Contract\n---\nBody\n```");
		expect(node.type.name).toBe("block:internal");
		expect(node.attrs.own).toBe(true);
		expect(node.attrs.internal).toBe(true);
	});

	it("reads a heading's brace group as attributes, outside the visible text", () => {
		const node = firstNode('## Salary review {internal title="Personnel"}');
		expect(node.type.name).toBe("heading");
		expect(node.textContent).toBe("Salary review");
		expect(node.attrs.attributes).toBe(' {internal title="Personnel"}');
		expect(node.attrs.publicTitle).toBe("Personnel");
		expect(node.attrs.own).toBe(true);
	});

	it("uses a heading's text as its public title when it has no title attribute", () => {
		const node = firstNode("## Budget {internal}");
		expect(node.attrs.publicTitle).toBe("Budget");
	});

	it("keeps braces that do not end the heading in the visible text", () => {
		const node = firstNode("## Use {plain} here");
		expect(node.textContent).toBe("Use {plain} here");
		expect(node.attrs.attributes).toBe("");
	});

	it("marks the blocks inside an internal heading scope as internal, but not as own marks", () => {
		const doc = projectDocument(
			"## Salary {internal}\n\nBody\n\n## Public\n\nOpen",
		);
		expect(doc.child(0).attrs.own).toBe(true);
		expect(doc.child(1).attrs.internal).toBe(true);
		expect(doc.child(1).attrs.own).toBe(false);
		expect(doc.child(2).attrs.internal).toBe(false);
		expect(doc.child(3).attrs.internal).toBe(false);
	});

	it("writes every shape back as the text it was read from", () => {
		const shapes = [
			"```todo\n---\nstatus: open\n---\nSend minutes\n```",
			"```todo\nJust a body\n```",
			"```todo\n---\n---\nbody\n```",
			"```todo\n```",
			"```internal\n---\ntitle: Contract\n---\nText with ```` four\n```",
			'## Salary review {internal title="Personnel"}',
			"## Budget",
			"## {internal}",
			"Plain paragraph",
		];
		for (const source of shapes) {
			const node = firstNode(source);
			expect(blockText(node), source).toBe(source);
		}
	});

	it("writes a changed type body with its front matter", () => {
		const node = firstNode("```todo\n---\nstatus: open\n---\nSend\n```");
		const edited = node.type.create(
			{ ...node.attrs },
			node.type.schema.text("Send minutes\n"),
		);
		expect(blockText(edited)).toBe(
			"```todo\n---\nstatus: open\n---\nSend minutes\n```",
		);
	});
});

describe("projection edge cases", () => {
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

	it("reads a typed fence that is not closed, as its body", () => {
		const node = projectDocument("```todo\nSend", registry).child(0);
		expect(node.type.name).toBe("block:todo");
		expect(node.attrs.frontMatter).toBeNull();
		expect(node.textContent).toBe("Send");
	});

	it("gives a typed fence with no line of content an empty body", () => {
		const node = projectDocument("```todo", registry).child(0);
		expect(node.type.name).toBe("block:todo");
		expect(node.textContent).toBe("");
	});

	it("gives a heading with only attributes an empty visible text", () => {
		const node = projectDocument("## {plain}", registry).child(0);
		expect(node.type.name).toBe("heading");
		expect(node.textContent).toBe("");
		expect(node.attrs.attributes).toBe("{plain}");
	});

	it("marks a heading with an unclosed internal group as its own mark", () => {
		const node = projectDocument("## Budget {internal", registry).child(0);
		expect(node.type.name).toBe("heading");
		expect(node.attrs.own).toBe(true);
	});

	it("writes a heading with only attributes back with its marker and attributes", () => {
		const doc = projectDocument("## {plain}\n\n## Budget {plain}", registry);
		expect(blockText(doc.child(0))).toBe("## {plain}");
		expect(blockText(doc.child(1))).toBe("## Budget {plain}");
	});

	it("writes a typed block with an empty front matter as an empty mapping", () => {
		expect(typeBlockText("todo", "", "Body")).toBe(
			"```todo\n---\n---\nBody\n```",
		);
	});

	it("ends a front matter with a line break when it has none", () => {
		expect(typeBlockText("todo", "status: open", "Body")).toBe(
			"```todo\n---\nstatus: open\n---\nBody\n```",
		);
	});

	it("writes an empty typed block as its fence alone", () => {
		expect(typeBlockText("todo", null, "")).toBe("```todo\n```");
	});

	it("closes a typed body with a line break when the body has none", () => {
		expect(typeBlockText("todo", null, "Body")).toBe("```todo\nBody\n```");
	});
});

describe("projection of blocks without a declared bare form", () => {
	it("reads a registered block without a bare form as Markdown", () => {
		const bareless = createSyntaxRegistry([
			{
				pluginId: "test:todos",
				contribution: {
					lang: "todo",
					body: "markdown",
					schema: v.object({}),
				},
			},
		]);
		expect(
			projectDocument("```todo\nSend\n```", bareless).child(0).type.name,
		).toBe("block:todo");
	});

	it("writes a heading whose attributes are missing with its marker and text alone", () => {
		const heading = visualSchemaFor(CORE_REGISTRY).schema.nodes.heading?.create(
			{ level: 2, attributes: null },
		);
		expect(blockText(heading as never)).toBe("## ");
	});
});
