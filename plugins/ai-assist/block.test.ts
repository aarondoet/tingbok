import type { SyntaxNode, SyntaxRoot } from "@tingbok/plugin-sdk";
import type { TestProtocol } from "@tingbok/plugin-sdk/testing";
import { describe, expect, it } from "vitest";
import { writeText } from "../../tests/helpers/minutes.ts";
import { blockOf, plainMarkdown, readable, uncheckedRule } from "./block.ts";
import manifest from "./manifest.ts";

const treeOf = (text: string): SyntaxRoot => {
	const protocol = {} as TestProtocol;
	writeText(protocol, text, manifest);
	return protocol.tree!;
};
/** An address that is shown as it is counts as text. */
const typesIn = (node: SyntaxNode): string[] => [
	node.type === "link" && !node["title"] ? "text" : node.type,
	...(node.children ?? []).flatMap(typesIn),
];

describe("what a model wrote", () => {
	it("keeps paragraphs and lists", () => {
		expect(
			plainMarkdown(
				"The group met.\nIt was late.\n\n\nResults:\n* one\n+ two\n\t• three\nThen:\n1. first\n2) second\n",
			),
		).toBe(
			"The group met.\nIt was late.\n\nResults:\n\n- one\n- two\n- three\n\nThen:\n\n1. first\n2) second",
		);
	});

	it("loses headings, quotes, rules, fences and what the model thought", () => {
		expect(
			plainMarkdown(
				"<think>\nHm.\n</think>\n```markdown\n## Result\n> ### Said\n---\n**Bold** and __more__\n```",
			),
		).toBe("Result\nSaid\nBold and more");
	});

	it.each([
		"## A new item",
		"```motion\n---\nid: M-1\n---\nx\n```",
		"~~~internal\nx\n~~~",
		"[[M-1]] [link](https://example.org) ![x](https://example.org/x.png)",
		"See www.example.org, HTTP://example.org or a@example.org",
		"<b>x</b> <script>alert(1)</script> &lt;b&gt;",
		"- [ ] do it {#T-1}",
		"#tag @anna ^[note] $x$ ==y== ~~z~~ `code` *a* _b_",
		"| a | b |\n| - | - |\n| 1 | 2 |",
		"text\n===\ntext\n---",
		"    indented code",
		"\\# not a heading",
		"- - a\n- 1. b\n- # c\n- > d",
		"{internal} \n:::x\n---\nref: x\n---",
		"- \n+ \n1.",
	])("becomes nothing but text and lists: %j", (answer) => {
		const tree = treeOf(
			`## Item\n\n${blockOf("r", "notes", plainMarkdown(answer))}\n`,
		);
		expect(tree.children.map(({ type }) => type)).toEqual(["heading", "block"]);
		const [, block] = tree.children;
		const allowed = ["block", "paragraph", "text", "list", "listItem", "break"];
		expect(typesIn(block!).filter((type) => !allowed.includes(type))).toEqual(
			[],
		);
	});

	it("shows where an address leads", () => {
		const tree = treeOf(
			plainMarkdown("[Click](https://example.org/a) now, www.example.org"),
		);
		const links = tree.children[0]!.children!.filter(
			({ type }) => type === "link",
		);
		expect(
			links.map(({ url, children }) => [url, children![0]!["value"]]),
		).toEqual([
			["https://example.org/a", "https://example.org/a"],
			["http://www.example.org", "www.example.org"],
		]);
	});

	it("reads the same without the backslashes", () => {
		const said = "He said: 5 * 3 [sic] costs $15 & more_or_less, see #4 {x}.";
		expect(readable(plainMarkdown(said))).toBe(said);
		expect(readable(plainMarkdown("1984. was a year"))).toBe(
			"1984. was a year",
		);
	});
});

describe("an unchecked text", () => {
	const check = (text: string) =>
		uncheckedRule.check!(treeOf(text), {} as never);

	it("blocks publishing wherever it stands", () => {
		const block = blockOf("r-1", "transcript", "Said.");
		const text = `## One\n\n${block}\n\n## Two {internal}\n\n${block}\n`;
		expect(uncheckedRule.level).toBe("critical");
		const found = check(text);
		expect(found.map(({ anchor }) => anchor.startLine)).toEqual([3, 13]);
		const { start, end } = found[0]!.anchor.offsets;
		expect(text.slice(start, end)).toBe(block);
	});

	it("is not there once somebody has checked it", () => {
		expect(check("## One\n\nSaid.\n")).toEqual([]);
	});
});
