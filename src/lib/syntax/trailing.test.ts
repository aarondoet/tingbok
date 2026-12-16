import { describe, expect, it } from "vitest";
import { isEscapedBrace, readTrailingBlock } from "./trailing.ts";
import { parse } from "./parse.ts";
import { serialize } from "./serialize.ts";
import { createSyntaxRegistry } from "./registry.ts";
import type { Heading, ListItem, Text } from "mdast";

const registry = createSyntaxRegistry([]);

/** The canonical text of a text, parsed and written without its source (every node canonical). */
function canonical(text: string): string {
	return serialize(parse(text), registry);
}

describe("trailing blocks of headings", () => {
	it("reads the attributes of a heading and removes them from its text", () => {
		const [heading] = parse("## Budget review {#H-1 due=2026-12-05}\n")
			.children as Heading[];
		expect(heading?.attributes).toEqual({
			id: "H-1",
			values: { due: "2026-12-05" },
			flags: [],
		});
		expect((heading?.children[0] as Text).value).toBe("Budget review");
	});

	it("keeps a malformed group as heading text and records it", () => {
		const [heading] = parse("## Plan {#H-2 bad=}\n").children as Heading[];
		expect(heading?.malformed).toEqual({
			group: "{#H-2 bad=}",
			internal: false,
		});
		expect(heading?.diagnostics?.map((d) => d.ruleId)).toEqual([
			"core/malformed-attributes",
		]);
	});

	it("reads a status attribute on a heading as an ordinary attribute, not a task", () => {
		const [heading] = parse("## Step {status=resolved}\n")
			.children as Heading[];
		expect(heading?.attributes?.values).toEqual({ status: "resolved" });
		expect(heading).not.toHaveProperty("status");
	});

	it("writes the attributes of a heading back in canonical order", () => {
		expect(canonical("## Title {#H-1 due=2026-12-05 internal}\n")).toBe(
			"## Title {#H-1 due=2026-12-05 internal}\n",
		);
	});
});

describe("trailing blocks of list items without a status", () => {
	it("reads the flags and the ID of a plain item", () => {
		const [item] = (
			parse("- Note {#N-1 internal}\n").children[0] as { children: ListItem[] }
		).children;
		expect(item?.attributes).toEqual({
			id: "N-1",
			values: {},
			flags: ["internal"],
		});
		expect(canonical("- Note {#N-1 internal}\n")).toBe(
			"- Note {#N-1 internal}\n",
		);
	});

	it("writes an empty item, which has no line to hold a block, as it is", () => {
		expect(canonical("-\n")).toBe("-\n");
	});

	it("keeps the text of an item with only a block", () => {
		const [item] = (parse("- {#N-2}\n").children[0] as { children: ListItem[] })
			.children;
		expect(item?.attributes?.id).toBe("N-2");
		expect(item).not.toHaveProperty("status");
	});
});

describe("escaped braces", () => {
	it("keeps the braces of an escaped group as text, in every position", () => {
		for (const text of [
			"- Use \\{placeholder}\n",
			"## Use \\{placeholder}\n",
		]) {
			const tree = parse(text);
			const node = tree.children[0] as { type: string; children: unknown[] };
			expect(node).not.toHaveProperty("attributes");
		}
	});

	it("reads an escaped backslash as a backslash, so the group after it is a block", () => {
		const [item] = (
			parse("- a \\\\{#X-1}\n").children[0] as { children: ListItem[] }
		).children;
		expect(item?.attributes?.id).toBe("X-1");
	});

	it("writes an escape before a brace group that would read as a block", () => {
		expect(canonical("- Use \\{placeholder}\n")).toBe(
			"- Use \\{placeholder}\n",
		);
		expect(canonical("## Use \\{placeholder}\n")).toBe(
			"## Use \\{placeholder}\n",
		);
	});

	it("writes an item that is only a block without a space before it", () => {
		expect(canonical("- {#N-2}\n")).toBe("- {#N-2}\n");
	});

	it("writes an item whose text ends in emphasis without an escape", () => {
		expect(canonical("- *emphasis*\n")).toBe("- *emphasis*\n");
	});

	it("never escapes a malformed group that names internal, so an edit cannot make it public", () => {
		const text = "- Plan {internal\n";
		const tree = parse(text);
		const item = (tree.children[0] as { children: ListItem[] })
			.children[0] as ListItem;
		expect(item.malformed?.internal).toBe(true);
		expect(canonical(text)).toBe("- Plan {internal\n");
	});

	it("tells an escaped brace from a plain one by the source, counting braces in order", () => {
		const source = "x {a} \\{b}";
		const node = {
			type: "text",
			value: "x {a} {b}",
			position: { start: { offset: 0 }, end: { offset: source.length } },
		} as Text;
		expect(isEscapedBrace(node, 2, source)).toBe(false);
		expect(isEscapedBrace(node, 6, source)).toBe(true);
	});

	it("is not escaped when the text has no position, or the source has no such brace", () => {
		const node = { type: "text", value: "a{b}" } as Text;
		expect(isEscapedBrace(node, 1, "a{b}")).toBe(false);
		const withPosition = {
			type: "text",
			value: "a{b}",
			position: { start: { offset: 0 }, end: { offset: 4 } },
		} as Text;
		expect(isEscapedBrace(withPosition, 1, "a&#123;b}")).toBe(false);
		expect(isEscapedBrace(withPosition, 1, "a\\\\{b}")).toBe(false);
	});

	it("shortens a text that has no position, as one a program built", () => {
		const text = { type: "text", value: "Call {#X-1}" };
		const found = readTrailingBlock(
			{ type: "paragraph", children: [text] } as never,
			"",
		);
		expect(found?.attributes?.id).toBe("X-1");
		expect(text).toEqual({ type: "text", value: "Call" });
	});

	it("reads no block from a line that ends in no group", () => {
		const paragraph = {
			type: "paragraph",
			children: [{ type: "text", value: "plain" }],
		};
		expect(readTrailingBlock(paragraph as never, "plain")).toBeUndefined();
		expect(
			readTrailingBlock({ type: "paragraph", children: [] } as never, ""),
		).toBeUndefined();
	});
});

describe("inline tokens of a line with a block", () => {
	const registry = createSyntaxRegistry([]);
	/** The tokens of the first line of a text: their type, name and source text. */
	const tokens = (text: string) => {
		const found: string[] = [];
		const walk = (node: {
			type: string;
			position?: { start: { offset?: number }; end: { offset?: number } };
			children?: unknown[];
		}) => {
			if (node.type === "mention" || node.type === "tag") {
				found.push(
					text.slice(node.position!.start.offset, node.position!.end.offset),
				);
			}
			for (const child of node.children ?? []) walk(child as typeof node);
		};
		walk(parse(text, registry.parseOptions) as never);
		return found;
	};

	it("are read as on a line without one, in list items and headings", () => {
		expect(tokens("- [x] Call @ben about #money {#T-1}")).toEqual([
			"@ben",
			"#money",
		]);
		expect(tokens("## Ask @ben about #money {internal}")).toEqual([
			"@ben",
			"#money",
		]);
		// A heading over two lines, and a suppression comment after the block.
		expect(tokens("Ask #money\nand @ben {internal}\n---")).toEqual([
			"#money",
			"@ben",
		]);
		expect(
			tokens("- [ ] #money {#T-1} <!-- lint-ignore core/unknown-id -->"),
		).toEqual(["#money"]);
	});

	it("are still not read from a text that is not exactly its source", () => {
		expect(tokens("- [ ] \\#money and @ben {#T-1}")).toEqual([]);
	});
});
