/*
 * The parser pipeline: GFM without task lists, frontmatter, the wiki-link
 * and the task-status extensions. Properties: the parser never throws, and every node's source
 * offsets lie inside the text, in document order.
 */
import * as fc from "fast-check";
import type { Root } from "mdast";
import { describe, expect, it } from "vitest";
import { parse, parseSafely } from "./parse.ts";
import type { RawNode } from "./parse.ts";

/** A node seen without its precise mdast type: the tests inspect extension fields by name. */
interface Loose {
	type: string;
	position?: {
		start: { line: number; column: number; offset?: number };
		end: { line: number; column: number; offset?: number };
	};
	children?: Loose[];
	[key: string]: unknown;
}

function asLoose(value: unknown): Loose {
	return value as Loose;
}

/** Every node of a tree, depth first, with its parent. */
function walk(
	node: Loose,
	visit: (node: Loose, parent: Loose | undefined) => void,
	parent?: Loose,
): void {
	visit(node, parent);
	for (const child of node.children ?? []) {
		walk(child, visit, node);
	}
}

function nodesOf(tree: Root): Loose[] {
	const nodes: Loose[] = [];
	walk(asLoose(tree), (node) => nodes.push(node));
	return nodes;
}

function listItems(tree: Root): Loose[] {
	return nodesOf(tree).filter((node) => node.type === "listItem");
}

/** The source text of a node, by its offsets. */
function sourceOf(text: string, node: Loose): string {
	return text.slice(
		node.position?.start.offset ?? 0,
		node.position?.end.offset ?? 0,
	);
}

describe("parse: GFM without task lists", () => {
	it("parses tables, strikethrough, footnotes and autolink literals", () => {
		const tree = parse(
			[
				"| a | b |",
				"| - | - |",
				"| 1 | 2 |",
				"",
				"~~gone~~ see https://example.org and a note[^1]",
				"",
				"[^1]: The note.",
			].join("\n"),
		);
		const types = nodesOf(tree).map((node) => node.type);
		expect(types).toContain("table");
		expect(types).toContain("delete");
		expect(types).toContain("link");
		expect(types).toContain("footnoteReference");
		expect(types).toContain("footnoteDefinition");
	});

	it("leaves a GFM task-list checkbox alone when no status is given", () => {
		const tree = parse("- [ ] plain");
		const [item] = listItems(tree);
		expect(item).toHaveProperty("checked", null);
		expect(item).toHaveProperty("status", "open");
	});
});

describe("parse: frontmatter", () => {
	it("turns the leading YAML block into a yaml node", () => {
		const text = "---\ntype: BM\ndate: 2026-12-24\n---\n\n## Opening\n";
		const tree = parse(text);
		const yaml = asLoose(tree.children[0]);
		expect(yaml.type).toBe("yaml");
		expect(sourceOf(text, yaml)).toBe("---\ntype: BM\ndate: 2026-12-24\n---");
	});
});

describe("parse: wiki links", () => {
	it("parses [[target]] inline, keeping the raw target", () => {
		const text = "See [[T-17]] and [[ M-4 ]] now.";
		const links = nodesOf(parse(text)).filter((n) => n.type === "wikiLink");
		expect(links.map((n) => n.target)).toEqual(["T-17", " M-4 "]);
		expect(sourceOf(text, links[0] as Loose)).toBe("[[T-17]]");
	});

	it("keeps everything that is not a complete wiki link as text", () => {
		for (const text of [
			"[[]]",
			"[[a[b]]",
			"[[a]b]]",
			"[[x",
			"[[x]",
			"[[x\ny]]",
			"[x]",
		]) {
			const types = nodesOf(parse(text)).map((node) => node.type);
			expect(types, text).not.toContain("wikiLink");
		}
	});

	it("takes precedence over a link reference of the same label", () => {
		const tree = parse("[[T-17]]\n\n[T-17]: https://example.org\n");
		const types = nodesOf(tree).map((node) => node.type);
		expect(types).toContain("wikiLink");
		expect(types).not.toContain("linkReference");
	});
});

describe("parse: task status", () => {
	it("gives a list item the identifier of each core status", () => {
		const tree = parse(
			"- [ ] open\n- [/] doing\n- [?] waiting\n- [x] done\n- [-] closed\n",
		);
		expect(listItems(tree).map((item) => item.status)).toEqual([
			"open",
			"in-progress",
			"waiting",
			"resolved",
			"cancelled",
		]);
	});

	it("removes the checkbox from the paragraph and keeps the content", () => {
		const text = "- [x] Book the room\n";
		const tree = parse(text);
		const [item] = listItems(tree) as Loose[];
		const paragraph = asLoose((item as Loose).children?.[0]);
		expect(sourceOf(text, paragraph)).toBe("[x] Book the room");
		const content = asLoose(paragraph.children?.[0]);
		expect(content.value).toBe("Book the room");
	});

	it("accepts a status followed by a line ending and more content", () => {
		const tree = parse("- [x]\n  continued\n");
		expect(listItems(tree)[0]).toHaveProperty("status", "resolved");
	});

	it("does not make a task of text that is not a status, not in a list or not followed by content", () => {
		for (const text of [
			"- [a] unknown character",
			"- [x]",
			"- [x]   ",
			"- [x]word",
			"- [xx] two characters",
			"[x] top level paragraph",
			"- item with [x] inside",
		]) {
			for (const item of listItems(parse(text))) {
				expect(item, text).not.toHaveProperty("status");
			}
		}
	});

	it("takes the statuses from the options", () => {
		const tree = parse("- [a] custom\n- [x] not registered\n", {
			statuses: [{ char: "a", status: "custom" }],
		});
		const [first, second] = listItems(tree);
		expect(first).toHaveProperty("status", "custom");
		expect(second).not.toHaveProperty("status");
	});

	it("rejects a status that is not exactly one character", () => {
		const statuses = (char: string) => [{ char, status: "x" }];
		expect(() => parse("- [x] a", { statuses: statuses("ab") })).toThrow(
			RangeError,
		);
		expect(() => parse("- [x] a", { statuses: statuses("") })).toThrow(
			RangeError,
		);
	});

	it("reuses the compiled processor for the same statuses", () => {
		const statuses = [
			{ char: " ", status: "open" },
			{ char: "x", status: "resolved" },
		];
		const first = parse("- [x] a", { statuses });
		const second = parse("- [x] a", { statuses });
		expect(listItems(first)[0]).toHaveProperty("status", "resolved");
		expect(listItems(second)[0]).toHaveProperty("status", "resolved");
	});
});

describe("parse: source offsets", () => {
	it("maps every node back to its source", () => {
		const text = "# Title\n\n- [x] Item with [[T-17]] and *emphasis*\n";
		const tree = parse(text);
		expect(sourceOf(text, listItems(tree)[0] as Loose)).toBe(
			"- [x] Item with [[T-17]] and *emphasis*",
		);
		expect(sourceOf(text, asLoose(tree.children[0]))).toBe("# Title");
	});

	it("keeps offsets right with CRLF line endings", () => {
		const text = "para\r\n\r\n- [ ] item\r\n";
		const tree = parse(text);
		expect(sourceOf(text, listItems(tree)[0] as Loose)).toBe("- [ ] item");
	});

	it("keeps offsets right after multi-byte characters", () => {
		const text = "Grüße 😀\n\n- [x] Ärger [[T-1]]\n";
		const link = nodesOf(parse(text)).find((n) => n.type === "wikiLink");
		expect(sourceOf(text, link as Loose)).toBe("[[T-1]]");
	});
});

describe("parseSafely", () => {
	it("returns a raw node with the error when the parser throws an error", () => {
		const tree = parseSafely(
			{
				parse() {
					throw new Error("boom");
				},
			},
			"ab\ncd",
		);
		const [raw] = tree.children as unknown as RawNode[];
		expect(raw).toMatchObject({ type: "raw", value: "ab\ncd", error: "boom" });
		expect(raw?.position).toMatchObject({
			start: { line: 1, column: 1, offset: 0 },
			end: { line: 2, column: 3, offset: 5 },
		});
	});

	it("reports a thrown value that is not an error as text", () => {
		const tree = parseSafely(
			{
				parse() {
					throw "plain";
				},
			},
			"",
		);
		expect((tree.children[0] as unknown as RawNode).error).toBe("plain");
	});

	it("passes the tree through when the parser succeeds", () => {
		const root: Root = { type: "root", children: [] };
		expect(parseSafely({ parse: () => root }, "x")).toBe(root);
	});
});

describe("parse: never throws and keeps offsets inside the text", () => {
	const markdownAlphabet = fc.constantFrom(
		"[",
		"]",
		"[[",
		"]]",
		"[x]",
		"[ ]",
		"[?]",
		"-",
		"- ",
		"* ",
		"1. ",
		" ",
		"  ",
		"\t",
		"\n",
		"\r\n",
		"\r",
		"`",
		"```",
		"~~~",
		"~~",
		"#",
		"## ",
		"---",
		"|",
		"\\",
		"*",
		"_",
		">",
		"<",
		"!",
		"&amp;",
		"[^1]",
		"[^1]: ",
		"https://e.org",
		"{",
		"}",
		"T-17",
		"x",
		"é",
		"😀",
	);
	const markdownLike = fc
		.array(markdownAlphabet, { maxLength: 60 })
		.map((parts) => parts.join(""));

	it("never throws on arbitrary strings", async () => {
		await fc.assert(
			fc.property(fc.string({ maxLength: 200 }), (text) => {
				expect(() => parse(text)).not.toThrow();
			}),
			{ numRuns: 300 },
		);
	});

	it("never throws on markdown-like strings", async () => {
		await fc.assert(
			fc.property(markdownLike, (text) => {
				expect(() => parse(text)).not.toThrow();
			}),
			{ numRuns: 300 },
		);
	});

	it("gives every node offsets inside the text, in document order", async () => {
		await fc.assert(
			fc.property(markdownLike, (text) => {
				const tree = parse(text);
				walk(asLoose(tree), (node, parent) => {
					const start = node.position?.start.offset;
					const end = node.position?.end.offset;
					if (start === undefined || end === undefined) {
						return;
					}
					expect(start).toBeGreaterThanOrEqual(0);
					expect(end).toBeGreaterThanOrEqual(start);
					expect(end).toBeLessThanOrEqual(text.length);
					const parentStart = parent?.position?.start.offset;
					const parentEnd = parent?.position?.end.offset;
					if (parentStart !== undefined && parentEnd !== undefined) {
						expect(start).toBeGreaterThanOrEqual(parentStart);
						expect(end).toBeLessThanOrEqual(parentEnd);
					}
				});
				// Siblings do not overlap and appear in order.
				walk(asLoose(tree), (node) => {
					const children = node.children ?? [];
					for (let index = 1; index < children.length; index++) {
						const previous = children[index - 1]?.position?.end.offset;
						const current = children[index]?.position?.start.offset;
						if (previous !== undefined && current !== undefined) {
							expect(current).toBeGreaterThanOrEqual(previous);
						}
					}
				});
			}),
			{ numRuns: 300 },
		);
	});

	it("maps wiki links back to their source text", async () => {
		await fc.assert(
			fc.property(markdownLike, (text) => {
				for (const node of nodesOf(parse(text))) {
					if (node.type === "wikiLink") {
						expect(sourceOf(text, node)).toMatch(/^\[\[[^[\]\r\n]+\]\]$/);
					}
				}
			}),
			{ numRuns: 300 },
		);
	});
});
