import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import * as fc from "fast-check";
import type { Root } from "mdast";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { parse } from "./parse.ts";
import { createSyntaxRegistry, type Registration } from "./registry.ts";
import { fenceFor, serialize } from "./serialize.ts";

const meeting = {
	lang: "meeting",
	bare: "yaml",
	body: "markdown",
	schema: v.object({
		date: v.optional(v.string()),
		location: v.optional(v.string()),
	}),
} satisfies SyntaxContribution;

const motion = {
	lang: "motion",
	bare: "markdown",
	body: "markdown",
	schema: v.object({ status: v.optional(v.string()) }),
} satisfies SyntaxContribution;

const flowchart = {
	lang: "flowchart",
	bare: "text",
	body: "text",
	schema: v.object({ subtitle: v.optional(v.string()) }),
} satisfies SyntaxContribution;

const registrations: Registration[] = [
	{ pluginId: "core", contribution: meeting },
	{ pluginId: "core", contribution: motion },
	{ pluginId: "acme:flow", contribution: flowchart },
];

const registry = createSyntaxRegistry(registrations);

/** Parses a text with the registry's parse options. */
function read(text: string): Root {
	return parse(text, registry.parseOptions);
}

/** Writes a tree canonically, without the source: every node is rendered. */
function canonical(tree: Root, blockForm?: "short" | "strict"): string {
	return serialize(tree, registry, { blockForm });
}

/** A node as the tests see it: its type and, when it has one, its source position. */
interface Loose {
	type: string;
	position?: { start: { offset: number }; end: { offset: number } };
}

/** The top-level nodes of a tree, as loose nodes that the tests may replace. */
function childrenOf(tree: Root): Loose[] {
	return tree.children as unknown as Loose[];
}

/** The top-level blocks of a tree. */
function blocksOf(tree: Root): Loose[] {
	return childrenOf(tree).filter((node) => node.type === "block");
}

/** A paragraph without a source position: what an edit puts in place of a node it changed. */
function changedParagraph(text: string): Loose {
	return {
		type: "paragraph",
		children: [{ type: "text", value: text }],
	} as unknown as Loose;
}

describe("serializing a document", () => {
	it("writes the canonical examples of the document format unchanged", () => {
		const text = [
			"---",
			"type: BM",
			"date: 2026-11-14 18:00",
			"attendees: [anna, ben]",
			"---",
			"",
			"## Opening",
			"",
			"## Budget",
			"",
			"```motion",
			"---",
			"id: M-4",
			"status: accepted",
			"votes: 5/1/2",
			"tags: [finances]",
			"---",
			"We buy a projector for up to 500 EUR.",
			"```",
			"",
			"- [ ] Send minutes to everyone {#T-17 due=2026-11-21}",
			"",
		].join("\n");
		expect(canonical(read(text))).toBe(text);
	});

	it("writes a body-less yaml block in the short form, and the strict form when asked", () => {
		const text = "```meeting\ndate: 2026-12-12 18:00\nlocation: Room 2\n```\n";
		expect(canonical(read(text))).toBe(text);
		expect(canonical(read(text), "strict")).toBe(
			"```meeting\n---\ndate: 2026-12-12 18:00\nlocation: Room 2\n---\n```\n",
		);
	});

	it("writes a markdown block without front matter in the short form, and the strict form when asked", () => {
		const text = "```motion\nWe buy stuff.\n```\n";
		expect(canonical(read(text))).toBe(text);
		expect(canonical(read(text), "strict")).toBe(
			"```motion\n---\n---\nWe buy stuff.\n```\n",
		);
	});

	it("keeps the strict form of a markdown block with front matter", () => {
		const text = "```motion\n---\nstatus: accepted\n---\nWe buy stuff.\n```\n";
		expect(canonical(read(text))).toBe(text);
	});

	it("writes a markdown block that starts with a rule line in the short form when it has no front matter", () => {
		expect(canonical(read("```motion\n---\n---\n***\n\nAfter.\n```\n"))).toBe(
			"```motion\n***\n\nAfter.\n```\n",
		);
		expect(canonical(read("```motion\n---\n---\n---\n\nAfter.\n```\n"))).toBe(
			"```motion\n***\n\nAfter.\n```\n",
		);
	});

	it("keeps the rule line of a block with front matter, written as ***", () => {
		const text = "```motion\n---\nstatus: accepted\n---\n***\n\nAfter.\n```\n";
		expect(canonical(read(text))).toBe(text);
	});

	it("keeps the comments and the key order of the front matter", () => {
		const text = [
			"```meeting",
			"location: Room 2 # the small one",
			"date: 2026-12-12 18:00",
			"```",
			"",
		].join("\n");
		expect(canonical(read(text))).toBe(text);
	});

	it("writes the front matter of a strict block with the same comments and key order", () => {
		const text = [
			"```meeting",
			"---",
			"location: Room 2 # the small one",
			"date: 2026-12-12 18:00",
			"---",
			"Body.",
			"```",
			"",
		].join("\n");
		expect(canonical(read(text))).toBe(text);
	});

	it("writes a raw body verbatim, in the short form when the body does not start with a rule line", () => {
		const text = "```flowchart\nstart -> end\n```\n";
		expect(canonical(read(text))).toBe(text);
		expect(
			canonical(read("```flowchart\n---\n---\n- not markdown *x*\n```\n")),
		).toBe("```flowchart\n- not markdown *x*\n```\n");
	});

	it("writes a raw body that starts with a rule line in the strict form", () => {
		const text = "```flowchart\n---\n---\n---\nx -> y\n```\n";
		expect(canonical(read(text))).toBe(text);
		expect(
			canonical(read("```flowchart\n---\nsubtitle: Flow\n---\nstart\n```\n")),
		).toBe("```flowchart\n---\nsubtitle: Flow\n---\nstart\n```\n");
	});

	it("writes an empty raw body in the short form, and the strict form when asked", () => {
		expect(canonical(read("```flowchart\n---\n---\n```\n"))).toBe(
			"```flowchart\n```\n",
		);
		expect(canonical(read("```flowchart\nx\n```\n"), "strict")).toBe(
			"```flowchart\n---\n---\nx\n```\n",
		);
	});

	it("writes a block without content as an empty short block", () => {
		expect(canonical(read("```meeting\n\n```\n"))).toBe("```meeting\n```\n");
	});

	it("keeps a fence longer than the fence of its inner code", () => {
		const text = "````motion\nBefore.\n\n```js\ncode\n```\n````\n";
		expect(canonical(read(text))).toBe(text);
		expect(fenceFor("plain")).toBe("```");
		expect(fenceFor("```")).toBe("````");
		expect(fenceFor("  `````")).toBe("``````");
	});

	it("writes the wiki-link and the inline tokens back as they were written", () => {
		const text = "## Budget\n\nSee [[T-17]] and @anna with #finance.\n";
		expect(canonical(read(text))).toBe(text);
	});

	it("writes the GFM tables, footnotes, strikethrough and autolinks", () => {
		const text = [
			"| a | b |",
			"| - | - |",
			"| ~~x~~ | y |",
			"",
			"Text[^1] and https://example.com.",
			"",
			"[^1]: The note.",
			"",
		].join("\n");
		const written = canonical(read(text));
		expect(childrenOf(read(written)).map((n) => n.type)).toEqual(
			childrenOf(read(text)).map((n) => n.type),
		);
		expect(canonical(read(written))).toBe(written);
	});

	it("writes a task with its children, the attribute block on its first line", () => {
		const text = "- [x] Book the room {#T-12}\n  - a sub item\n";
		expect(canonical(read(text))).toBe(text);
	});

	it("writes a task without text with its status attribute", () => {
		expect(canonical(read("- {status=resolved}\n"))).toBe(
			"- {status=resolved}\n",
		);
	});

	it("writes a task with only its attribute block without a text", () => {
		expect(canonical(read("- [x] {#T-1}\n"))).toBe("- [x] {#T-1}\n");
	});

	it("writes the body of an unknown block type as it was (a code node)", () => {
		const text = "```unknown\nkeep me\n```\n";
		expect(canonical(read(text))).toBe(text);
	});

	it("keeps a block whose front matter cannot be read as it was written", () => {
		const broken = "```meeting\n---\nkey: [unclosed\n---\nBody\n```\n";
		const tree = read(broken);
		expect(blocksOf(tree)).toHaveLength(1);
		expect(canonical(tree)).toBe(broken);
	});

	it("keeps the front matter of a block that is not closed as written", () => {
		const unclosed = "```meeting\n---\ndate: 2026-12-12\n";
		expect(canonical(read(unclosed))).toBe(
			"```meeting\n---\ndate: 2026-12-12\n```\n",
		);
	});

	it("writes a front matter that is not a mapping as written", () => {
		const notMapping = "```meeting\n---\n- one\n- two\n---\n```\n";
		expect(canonical(read(notMapping))).toBe(notMapping);
	});

	it("writes a block whose type is not registered as a strict block", () => {
		const tree = read("```meeting\ndate: 2026-12-12\n```\n");
		expect(
			serialize(tree, {
				statuses: registry.statuses,
				blockFor: () => undefined,
			}),
		).toBe("```meeting\n---\ndate: 2026-12-12\n---\n```\n");
	});

	it("writes a block with neither body nor children as an empty block", () => {
		const tree = {
			type: "root",
			children: [
				{
					type: "block",
					lang: "motion",
					frontMatter: { source: "", data: {} },
				},
			],
		} as unknown as Root;
		expect(serialize(tree, registry)).toBe("```motion\n```\n");
	});

	it("writes an empty document as the empty text", () => {
		expect(canonical(read(""))).toBe("");
		expect(serialize(read("\n\n"), registry)).toBe("");
	});

	it("writes the blank text around the copied regions as it was", () => {
		const text = "\n\n## A\n\nText.\n\n\n";
		expect(serialize(read(text), registry, { source: text })).toBe(text);
	});

	it("writes the copied regions with their own line endings", () => {
		const text = "## A\r\n\r\nText.\r\n";
		expect(serialize(read(text), registry, { source: text })).toBe(text);
	});

	it("drops the text before the first node and after the last one when a removed node held it", () => {
		const leading = read("Intro.\n\n## A\n");
		childrenOf(leading).splice(0, 1);
		expect(serialize(leading, registry, { source: "Intro.\n\n## A\n" })).toBe(
			"## A\n",
		);
		const trailing = read("## A\n\nOutro.\n");
		childrenOf(trailing).splice(1, 1);
		expect(serialize(trailing, registry, { source: "## A\n\nOutro.\n" })).toBe(
			"## A\n",
		);
	});

	it("renders a node whose position is outside the source", () => {
		expect(serialize(read("## A\n"), registry, { source: "##" })).toBe(
			"## A\n",
		);
	});

	it("renders a node without a position from the canonical writer", () => {
		const tree = read("## A\n\nText.\n");
		const [heading] = childrenOf(tree);
		const detached = {
			type: "root",
			children: [{ ...heading, position: undefined }],
		} as unknown as Root;
		expect(serialize(detached, registry, { source: "## A\n\nText.\n" })).toBe(
			"## A\n",
		);
	});

	it("writes a front matter node without a position as a fence of its value", () => {
		const tree = {
			type: "root",
			children: [
				{ type: "yaml", value: "type: BM" },
				{ type: "yaml", value: "" },
			],
		} as unknown as Root;
		expect(serialize(tree, registry)).toBe("---\ntype: BM\n---\n\n---\n---\n");
	});

	it("writes a raw node as its text", () => {
		const tree = {
			type: "root",
			children: [{ type: "raw", value: "{{ kept }}", error: "broken" }],
		} as unknown as Root;
		expect(serialize(tree, registry)).toBe("{{ kept }}\n");
	});
});

describe("verbatim regions", () => {
	it("copies the untouched regions byte for byte when one block is replaced", () => {
		const text = [
			"---",
			"type: BM",
			"---",
			"",
			"## Opening",
			"",
			"```motion",
			"---",
			"  id:   M-4 # kept as it is",
			"---",
			"We   buy  a projector.",
			"```",
			"",
			"## Budget",
			"",
			"Text.   ",
			"",
		].join("\n");
		const tree = read(text);
		const [block] = blocksOf(tree);
		const children = childrenOf(tree);
		children[children.indexOf(block as Loose)] = changedParagraph("Changed.");
		const output = serialize(tree, registry, { source: text });
		expect(
			output.startsWith(text.slice(0, block?.position?.start.offset)),
		).toBe(true);
		expect(output.endsWith(text.slice(block?.position?.end.offset))).toBe(true);
		expect(output).toContain("Changed.");
		expect(output).toContain("Text.   \n");
	});

	it("keeps the text of the neighbours of a changed paragraph", () => {
		const text = "## One\n\nKept   text.\n\n## Two\n\nChange me.\n";
		const tree = read(text);
		childrenOf(tree)[3] = changedParagraph("Changed.");
		expect(serialize(tree, registry, { source: text })).toBe(
			"## One\n\nKept   text.\n\n## Two\n\nChanged.\n",
		);
	});

	it("separates two copied nodes with a blank line when a node between them was removed", () => {
		const text = "## A\n\nOne.\n\n## B\n";
		const tree = read(text);
		childrenOf(tree).splice(1, 1);
		expect(serialize(tree, registry, { source: text })).toBe("## A\n\n## B\n");
	});
});

describe("canonical form (property tests)", () => {
	const word = fc.stringMatching(/^[a-z]{1,8}$/);
	const sentence = fc
		.array(word, { minLength: 1, maxLength: 5 })
		.map((words) => words.join(" "));

	const task = fc
		.tuple(
			sentence,
			fc.constantFrom("", " {#T-1 due=2026-11-21}", " {status=waiting}"),
		)
		.map(([text, attributes]) => `- [ ] ${text}${attributes}`);

	const motionBlock = fc
		.tuple(sentence, fc.boolean())
		.map(([text, withFrontMatter]) =>
			withFrontMatter
				? `\`\`\`motion\n---\nstatus: accepted\n---\n${text}\n\`\`\``
				: `\`\`\`motion\n${text}\n\`\`\``,
		);

	const meetingBlock = fc
		.tuple(word, fc.constantFrom("", "date: 2026-12-12 18:00\n"))
		.map(([place, date]) => `\`\`\`meeting\n${date}location: ${place}\n\`\`\``);

	const item = fc.oneof(
		sentence,
		task,
		motionBlock,
		meetingBlock,
		sentence.map((text) => `${text} [[T-17]] @anna`),
	);

	const section = fc
		.tuple(sentence, fc.array(item, { minLength: 0, maxLength: 3 }))
		.map(([title, items]) =>
			[`## ${title}`, "", ...items.map((text) => `${text}\n`)].join("\n"),
		);

	const document = fc
		.tuple(
			fc.option(fc.constant("---\ntype: BM\n---\n\n"), { nil: "" }),
			fc.array(section, { minLength: 0, maxLength: 4 }),
		)
		.map(([frontMatter, sections]) => `${frontMatter}${sections.join("\n")}`);

	it("is a fixed point: serializing the canonical text again returns it", async () => {
		await fc.assert(
			fc.property(document, (text) => {
				const once = canonical(read(text));
				expect(canonical(read(once))).toBe(once);
			}),
			{ numRuns: 200 },
		);
	});

	it("copies a canonical text unchanged when the source is given", async () => {
		await fc.assert(
			fc.property(document, (text) => {
				const once = canonical(read(text));
				expect(serialize(read(once), registry, { source: once })).toBe(once);
			}),
			{ numRuns: 200 },
		);
	});

	it("leaves every other block byte for byte when one block is edited", async () => {
		await fc.assert(
			fc.property(document, fc.nat(), (text, pick) => {
				const source = canonical(read(text));
				const tree = read(source);
				const blocks = blocksOf(tree);
				fc.pre(blocks.length > 0);
				const target = blocks[pick % blocks.length] as Loose;
				const children = childrenOf(tree);
				children[children.indexOf(target)] = changedParagraph("Replaced.");
				const output = serialize(tree, registry, { source });
				const start = target.position?.start.offset as number;
				const end = target.position?.end.offset as number;
				expect(output.startsWith(source.slice(0, start))).toBe(true);
				expect(output.endsWith(source.slice(end))).toBe(true);
				expect(output).toContain("Replaced.");
			}),
			{ numRuns: 200 },
		);
	});
});

describe("serializing a rewritten node", () => {
	it("writes a rewritten node canonically, and keeps the blank text around it from the source", () => {
		const text = "---\ntitle: a\n---\n## Budget\n\nText.\n";
		const tree = parse(text, createSyntaxRegistry([]).parseOptions);
		const front = tree.children[0] as unknown as {
			value: string;
			rewritten?: boolean;
		};
		front.value = "title: b\n";
		front.rewritten = true;

		expect(serialize(tree, createSyntaxRegistry([]), { source: text })).toBe(
			"---\ntitle: b\n---\n## Budget\n\nText.\n",
		);
	});
});

describe("a task that does not fit on one line", () => {
	const todo = {
		lang: "todo",
		schema: v.object({
			id: v.optional(v.string()),
			status: v.optional(v.string()),
			assignees: v.optional(v.union([v.string(), v.array(v.string())])),
			tags: v.optional(v.union([v.string(), v.array(v.string())])),
			due: v.optional(v.string()),
		}),
		bare: "markdown",
		body: "markdown",
	} as const satisfies SyntaxContribution;
	const withTodos = createSyntaxRegistry([
		{ pluginId: "builtin:todos", contribution: todo },
	]);
	/** Parses a text and marks its first list, and the list items at `changed`, as edited. */
	function rewrite(text: string, ...changed: number[]): string {
		const tree = parse(text, withTodos.parseOptions);
		const list = tree.children.find((node) => node.type === "list")!;
		delete list.position;
		for (const index of changed) {
			delete (list as { children: { position?: unknown }[] }).children[index]!
				.position;
		}
		return serialize(tree, withTodos, { source: text });
	}

	it("becomes a todo fence with its attributes, between the items around it", () => {
		const text = [
			"- [ ] first",
			"- [x] long task {#T-1 assignees=anna,ben due=2026-03-02}",
			"",
			"  continued here",
			"- [ ] last",
		].join("\n");
		const written = rewrite(text, 1);
		expect(written).toBe(
			[
				"- [ ] first",
				"",
				"```todo",
				"---",
				"id: T-1",
				"status: resolved",
				"assignees:",
				"  - anna",
				"  - ben",
				"due: 2026-03-02",
				"---",
				"long task",
				"",
				"continued here",
				"```",
				"",
				"- [ ] last",
				"",
			].join("\n"),
		);
		const again = parse(written, withTodos.parseOptions);
		expect(again.children.map((node) => node.type)).toEqual([
			"list",
			"block",
			"list",
		]);
	});

	it("keeps the numbers of an ordered list and takes its nested items along", () => {
		const written = rewrite(
			["3. [ ] parent", "   - [ ] child", "4. [ ] next"].join("\n"),
			0,
		);
		expect(written).toContain("- [ ] child");
		expect(written).toContain("status: open");
		expect(written).toContain("4. [ ] next");
	});

	it("numbers the rest of an ordered list without a start from one", () => {
		const tree = parse(
			["1. [ ] one", "   more", "2. [ ] two"].join("\n"),
			withTodos.parseOptions,
		);
		const list = tree.children[0] as {
			start?: number | null;
			position?: unknown;
			children: { position?: unknown }[];
		};
		delete list.position;
		delete list.children[0]!.position;
		list.start = null;
		expect(serialize(tree, withTodos)).toContain("2. [ ] two");
	});

	it("leaves alone a task that is not edited, fits, or is flagged, and other items", () => {
		const long = ["- [ ] one", "  two", "- [ ] short"].join("\n");
		expect(rewrite(long, 1)).not.toContain("```todo");
		const flagged = ["- [ ] secret {internal}", "", "  more"].join("\n");
		expect(rewrite(flagged, 0)).not.toContain("```todo");
		expect(rewrite(["- plain", "  item"].join("\n"), 0)).not.toContain(
			"```todo",
		);
	});

	it("stays a list item where no todo type exists", () => {
		const tree = parse(
			"- [ ] one\n  two",
			createSyntaxRegistry([]).parseOptions,
		);
		expect(serialize(tree, createSyntaxRegistry([]))).toContain("- [ ] one");
	});
});
