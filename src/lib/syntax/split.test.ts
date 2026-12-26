/*
 * The splitter. Property: every split point is a top-level level-2
 * heading of the full parse, so the scanner never splits inside a fence, an HTML block, the front
 * matter or a container. Examples pin the rules one by one.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parse } from "./parse.ts";
import { frontMatterEnd, splitStarts } from "./split.ts";

/** The offsets of the top-level level-2 headings of the full parse. */
function realHeadings(text: string): Set<number> {
	const root = parse(text) as unknown as {
		children: {
			type: string;
			depth?: number;
			position?: { start: { offset?: number } };
		}[];
	};
	const offsets = root.children
		.filter((node) => node.type === "heading" && node.depth === 2)
		.map((node) => node.position?.start.offset ?? -1);
	return new Set(offsets);
}

/** The text of each block, for readable assertions. */
function blocksOf(text: string): string[] {
	const starts = splitStarts(text);
	return starts.map((start, index) =>
		text.slice(start, starts[index + 1] ?? text.length),
	);
}

describe("splitStarts: the agenda headings", () => {
	it("gives block 0 alone for a text without agenda headings", () => {
		expect(splitStarts("")).toEqual([0]);
		expect(splitStarts("Just text.\n\n### Not a split\n")).toEqual([0]);
	});

	it("starts a block at each level-2 heading at column 0", () => {
		const text = "Preamble\n\n## One\n\nBody\n\n## Two\n";
		expect(blocksOf(text)).toEqual([
			"Preamble\n\n",
			"## One\n\nBody\n\n",
			"## Two\n",
		]);
	});

	it("accepts a heading followed by the end of the line, and both line endings", () => {
		expect(splitStarts("##\n## a\n")).toEqual([0, 3]);
		expect(splitStarts("x\r\n## a\r\ny\r\n")).toEqual([0, 3]);
	});

	it("does not take lines that only look like headings", () => {
		for (const text of [
			"###  not level 2\n",
			"##x not a heading\n",
			"  ## indented\n",
			"\t## tab\n",
			"text ## inline\n",
			"##\tnot followed by a space\n",
		]) {
			expect(splitStarts(text), text).toEqual([0]);
		}
	});

	it("does not split a first heading at offset 0 twice", () => {
		const text = "## First\n\n## Second\n";
		expect(splitStarts(text)).toEqual([0, text.indexOf("## Second")]);
	});
});

describe("splitStarts: front matter", () => {
	it("keeps the front matter in block 0", () => {
		const text = "---\ntype: BM\n## not a heading\n---\n\n## One\n";
		expect(splitStarts(text)).toEqual([0, text.indexOf("## One")]);
	});

	it("does not split when the front matter never closes", () => {
		expect(splitStarts("---\ntype: BM\n\n## One\n")).toEqual([0]);
	});

	it("takes an opening line with trailing blanks as the front matter fence", () => {
		expect(splitStarts("--- \n## One\n---\n")).toEqual([0]);
	});
});

describe("splitStarts: code fences", () => {
	it("does not split inside a backtick or tilde fence", () => {
		const text =
			"```\n## inside\n```\n\n~~~md\n## inside too\n~~~\n\n## real\n";
		expect(blocksOf(text).map((block) => block.split("\n")[0])).toEqual([
			"```",
			"## real",
		]);
	});

	it("closes a fence only with the same character and at least the same length", () => {
		const text = "````\n## a\n```\n## b\n````\n## real\n";
		const starts = splitStarts(text);
		expect(starts).toEqual([0, text.indexOf("## real")]);
	});

	it("treats an unclosed fence as running to the end of the text", () => {
		expect(splitStarts("```\n## never\n\n## also never\n")).toEqual([0]);
	});

	it("does not open a fence from an info string that contains a backtick", () => {
		expect(splitStarts("```inline ` code```\n## real\n")).toEqual([0, 20]);
	});

	it("does not open a fence indented by four spaces", () => {
		const text = "    ```\n## real\n";
		expect(splitStarts(text)).toEqual([0, text.indexOf("## real")]);
	});
});

describe("splitStarts: HTML blocks", () => {
	it("does not split inside a raw block that ends with its end marker", () => {
		const text = "<pre>\n\n## inside\n</pre>\n\n## real\n";
		expect(splitStarts(text)).toEqual([0, text.indexOf("## real")]);
	});

	it("does not split inside a comment, even across blank lines", () => {
		const text = "<!--\n\n## inside\n\n-->\n\n## real\n";
		expect(splitStarts(text)).toEqual([0, text.indexOf("## real")]);
	});

	it("ends a block of the blank-line kind at the blank line", () => {
		const text = "<div>\n## inside\n\n## real\n";
		expect(splitStarts(text)).toEqual([0, text.indexOf("## real")]);
	});

	it("ends a single-line comment on its own line", () => {
		const text = "<!-- note -->\n## real\n";
		expect(splitStarts(text)).toEqual([0, 14]);
	});

	it("does not split inside an unclosed raw block", () => {
		expect(splitStarts("<script>\n## inside\n")).toEqual([0]);
	});

	it("keeps the end-marker rules for processing instructions, declarations and CDATA", () => {
		for (const text of [
			"<?php\n## in\n?>\n## real\n",
			"<!DOCTYPE x\n## in\n>\n## real\n",
			"<![CDATA[\n## in\n]]>\n## real\n",
		]) {
			expect(splitStarts(text), text).toEqual([0, text.indexOf("## real")]);
		}
	});
});

describe("splitStarts: fences and raw blocks in uncertain HTML", () => {
	it("splits nothing after a fence that opens in an HTML block of the blank-line kind", () => {
		// The parser reads `</pre>` and the fence line as one HTML block that ends at the blank line,
		// so the fence opened later runs to the end and the heading is not one.
		const text = "</pre>\n```\n\n````\n\n## Heading\n";
		expect(splitStarts(text)).toEqual([0]);
	});

	it("splits nothing after a raw block that opens in such an HTML block", () => {
		const text = "<b>\n<pre>\n\n## x\n</pre>\n\n## real\n";
		expect(splitStarts(text)).toEqual([0]);
	});
});

describe("splitStarts: indented fences", () => {
	it("splits nothing after a fence opened with indentation", () => {
		// The fence may sit inside a list item that the column-0 heading ends, after which the
		// next fence line opens a new block. Such a text is not split from then on.
		const text = "- item\n   ```\n## Heading\n   ```\n## Heading";
		expect(splitStarts(text)).toEqual([0]);
	});

	it("still splits before the first indented fence", () => {
		const text = "## One\n\n## Two\n\n  ```\n## inside\n  ```\n\n## Three\n";
		expect(splitStarts(text)).toEqual([0, text.indexOf("## Two")]);
	});
});

describe("frontMatterEnd", () => {
	it("gives the offset of the body after a closed front matter", () => {
		const lf = "---\ntype: X\n---\nbody";
		expect(frontMatterEnd(lf)).toBe(lf.indexOf("body"));
		const crlf = "---\r\ntype: X\r\n---\r\nbody";
		expect(frontMatterEnd(crlf)).toBe(crlf.indexOf("body"));
	});

	it("gives the text's end when the front matter closes on the last line", () => {
		const text = "---\ntype: X\n---";
		expect(frontMatterEnd(text)).toBe(text.length);
	});

	it("gives 0 without a closed front matter", () => {
		expect(frontMatterEnd("body\n---\n")).toBe(0);
		expect(frontMatterEnd("---\ntype: X\n")).toBe(0);
	});
});

describe("splitStarts: line endings", () => {
	it("does not split a text with a lone CR, which it cannot classify", () => {
		expect(splitStarts("a\r## b\n## c\n")).toEqual([0]);
	});
});

describe("splitStarts: properties", () => {
	const LINES = [
		"## Heading",
		"# h1",
		"### h3",
		"text",
		"",
		"```",
		"~~~",
		"````",
		"   ```",
		"<!-- c",
		"-->",
		"<pre>",
		"</pre>",
		"<div>",
		"- item",
		"  ## indented",
		"> quote",
		"    code",
		"[a]: http://x",
		"[^1]: note",
		"| a | b |",
		"| - | - |",
		"---",
		"...",
		"##",
		"##x",
		"<b>text",
		"  ## x",
		"- ```",
		"  ```",
		"  text",
		"<?",
		"?>",
		"<!X",
		"<script>",
		"</script>",
		"\t## tab",
		"1. ## num",
		"  ~~~",
		"   1. nested",
		"    ## four",
		"  ```",
		"<div>",
		"- item",
	];

	it("never throws and always starts with 0, in ascending order", async () => {
		await fc.assert(
			fc.property(fc.string({ unit: "binary" }), (text) => {
				const starts = splitStarts(text);
				expect(starts[0]).toBe(0);
				for (let i = 1; i < starts.length; i++) {
					expect(starts[i]).toBeGreaterThan(starts[i - 1] as number);
				}
			}),
		);
	});

	it("only splits at top-level level-2 headings of the full parse", async () => {
		await fc.assert(
			fc.property(
				fc.array(fc.constantFrom(...LINES), { minLength: 1, maxLength: 16 }),
				fc.constantFrom("\n", "\r\n"),
				(lines, eol) => {
					const text = lines.join(eol);
					const headings = realHeadings(text);
					for (const start of splitStarts(text).slice(1)) {
						expect(headings.has(start), JSON.stringify(text)).toBe(true);
					}
				},
			),
			{ numRuns: 1500 },
		);
	});
});
