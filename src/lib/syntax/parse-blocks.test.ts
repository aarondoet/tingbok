/*
 * The split path: `parseBlocks` with `combine` equals `parse` of the same text, the
 * cache holds one entry per current block, and a definition re-parses only the blocks that refer to
 * its label. The assertions count parser runs, never time, so they are deterministic.
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BlockCache } from "./block-cache.ts";
import { combine, toRoot } from "./combine.ts";
import {
	type BlockParse,
	parse,
	parseBlocks,
	parserFingerprint,
} from "./parse.ts";
import { splitStarts } from "./split.ts";

/** A cache of block parses, as a session keeps it. */
type Cache = BlockCache<BlockParse>;

function newCache(): Cache {
	return new BlockCache<BlockParse>(parserFingerprint());
}

/** The split path of a text, materialised as one tree. */
function viaBlocks(text: string, cache?: Cache) {
	return toRoot(combine(parseBlocks(text, { cache })));
}

/** The number of parser runs a split parse makes, and the texts it ran on. */
function countRuns(text: string, cache: Cache) {
	const ran: string[] = [];
	parseBlocks(text, {
		cache,
		onParse: (blockText) => ran.push(blockText),
	});
	return ran;
}

/** Lines that exercise the parts of the format the splitter and the stand-ins must get right. */
const LINES = [
	"## Heading",
	"## Second",
	"### level three",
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
	"<b>x",
	"- item",
	"  ## indented",
	"> quote",
	"    code",
	"[a]: http://x",
	'[Foo Bar]: http://y "t"',
	"[Multi\n  Line]: http://m",
	"[^1]: note",
	"[^n]: second note",
	"    continued after a blank",
	"  indented continuation",
	"See [a] and [foo bar] and [^1].",
	"Refs [b][] and [x][a] and [^n] and [Multi Line].",
	"[b]: http://b",
	"[^Q]: q",
	"[q] [^Q] [x]",
	"| a | b |",
	"| - | - |",
	"---",
	"...",
	"##",
	"##x",
	"> [a]: http://z",
	"- [ ] task [a]",
	"[[T-17]] and [a]",
	"mail a\\@example.org and [a]",
];

describe("parseBlocks and combine equal parse", () => {
	it("gives the same tree for generated documents", async () => {
		await fc.assert(
			fc.property(
				fc.array(fc.constantFrom(...LINES), { minLength: 1, maxLength: 18 }),
				fc.boolean(),
				fc.constantFrom("\n", "\r\n"),
				(lines, frontMatter, eol) => {
					const body = lines.join(eol);
					const text = frontMatter
						? `---${eol}type: X${eol}---${eol}${body}`
						: body;
					expect(viaBlocks(text)).toEqual(parse(text));
				},
			),
			{ numRuns: 1500 },
		);
		// The 1500 runs took 5.1 s under the concurrent coverage run, over the default 5 s timeout.
	}, 30_000);

	it("gives the same tree when the blocks come from the cache", async () => {
		const cache = newCache();
		await fc.assert(
			fc.property(
				fc.array(fc.constantFrom(...LINES), { minLength: 1, maxLength: 14 }),
				(lines) => {
					const text = lines.join("\n");
					expect(viaBlocks(text, cache)).toEqual(parse(text));
					// A second run on the same text is answered from the cache, unchanged.
					expect(viaBlocks(text, cache)).toEqual(parse(text));
				},
			),
			{ numRuns: 400 },
		);
	});

	it("handles a lone CR, a document without a trailing newline and an empty text", () => {
		for (const text of [
			"",
			"a\r## b\n[a]: http://x\n",
			"---\ntype: X\n---",
			"---\ntype: X\n---\n[a]: #\n\nSee [a].\n## Two\n[b]: #\n",
			"text\n[^1]\n\n## Two\n\n[^1]: note\n",
			"[a]: http://x\n\n## Two\n\nSee [a].\n",
		]) {
			expect(viaBlocks(text), JSON.stringify(text)).toEqual(parse(text));
		}
	});

	it("never throws on any text", async () => {
		await fc.assert(
			fc.property(fc.string({ unit: "binary" }), (text) => {
				expect(() => parseBlocks(text)).not.toThrow();
			}),
		);
	});
});

describe("parseBlocks: the cache", () => {
	const DOC = "## A\n\ntext one\n\n## B\n\ntext two\n\n## C\n\ntext three\n";

	it("parses every block once and then nothing when nothing changed", () => {
		const cache = newCache();
		expect(countRuns(DOC, cache)).toHaveLength(3);
		expect(countRuns(DOC, cache)).toHaveLength(0);
		expect(cache.size).toBe(3);
	});

	it("parses exactly one block after an edit to one agenda item, and one again on undo", () => {
		const cache = newCache();
		countRuns(DOC, cache);
		const edited = DOC.replace("text two", "text 2 changed");
		const ran = countRuns(edited, cache);
		expect(ran).toEqual(["## B\n\ntext 2 changed\n\n"]);
		expect(cache.size).toBe(3);
		expect(countRuns(DOC, cache)).toEqual(["## B\n\ntext two\n\n"]);
		expect(cache.size).toBe(3);
	});

	it("keeps one entry per current block through a random sequence of edits", async () => {
		const cache = newCache();
		await fc.assert(
			fc.property(
				fc.array(
					fc.record({
						block: fc.nat(3),
						line: fc.constantFrom(...LINES),
					}),
					{ minLength: 1, maxLength: 25 },
				),
				(edits) => {
					let text = DOC;
					for (const edit of edits) {
						const starts = splitStarts(text);
						const bounds = starts.map((start, index) => [
							start,
							starts[index + 1] ?? text.length,
						]);
						const [start, end] = bounds[edit.block % bounds.length] as [
							number,
							number,
						];
						text = `${text.slice(0, start)}${edit.line}\n\n${text.slice(end)}`;
						const starts2 = splitStarts(text);
						const texts = starts2.map((from, index) =>
							text.slice(from, starts2[index + 1] ?? text.length),
						);
						countRuns(text, cache);
						expect(cache.size).toBe(new Set(texts).size);
						expect(viaBlocks(text, cache)).toEqual(parse(text));
					}
				},
			),
			{ numRuns: 150 },
		);
	});

	it("clears the cache and parses every block again when the registry changes", () => {
		const cache = newCache();
		countRuns(DOC, cache);
		const ran: string[] = [];
		parseBlocks(DOC, {
			cache,
			statuses: [
				{ char: " ", status: "open" },
				{ char: "x", status: "resolved" },
				{ char: "a", status: "custom" },
			],
			onParse: (blockText) => ran.push(blockText),
		});
		expect(ran).toHaveLength(3);
		expect(cache.size).toBe(3);
	});

	it("works without a cache", () => {
		const parsed = parseBlocks(DOC);
		expect(parsed.blocks.map((block) => block.start)).toEqual([
			0,
			DOC.indexOf("## B"),
			DOC.indexOf("## C"),
		]);
		expect(toRoot(combine(parsed))).toEqual(parse(DOC));
	});
});

describe("parseBlocks: blocks that repeat and long brackets", () => {
	it("parses a block text once when the document repeats it", () => {
		const text = "## Same\n\nbody\n\n## Same\n\nbody\n\n";
		const ran: string[] = [];
		const parsed = parseBlocks(text, {
			onParse: (blockText) => ran.push(blockText),
		});
		expect(parsed.blocks).toHaveLength(2);
		expect(ran).toHaveLength(1);
		expect(toRoot(combine(parsed))).toEqual(parse(text));
	});

	it("keeps the parse of a bracket span longer than any label", () => {
		const long = "x".repeat(1100);
		const text = `[${long}]: http://far\n\n## B\n\nSee [${long}].\n`;
		expect(viaBlocks(text)).toEqual(parse(text));
	});
});

describe("parseBlocks: definitions across agenda items", () => {
	const A = "## A\n\nSee [foo].\n\n";
	const B = "## B\n\n[foo]: http://x\n\n";
	const C = "## C\n\nplain\n";

	it("re-parses a block that refers to a label only when that label changes", () => {
		const cache = newCache();
		const first = `${A}${B}${C}`;
		expect(viaBlocks(first, cache)).toEqual(parse(first));

		// A new URL for the same label: only the definition's own block is parsed again.
		const url = `${A}${B.replace("http://x", "http://y")}${C}`;
		expect(countRuns(url, cache)).toEqual([B.replace("http://x", "http://y")]);
		expect(viaBlocks(url, cache)).toEqual(parse(url));

		// A new label: the reference in A now points elsewhere, so A is parsed again as well.
		const renamed = `${A}${B.replace("[foo]", "[bar]")}${C}`;
		expect(countRuns(renamed, cache)).toEqual([B.replace("[foo]", "[bar]"), A]);
		expect(viaBlocks(renamed, cache)).toEqual(parse(renamed));
	});

	it("resolves a reference to a definition in a later item and a footnote in an earlier one", () => {
		const text =
			"## A\n\nSee [^n] and [late].\n\n## B\n\n[late]: http://l\n\n[^n]: note\n";
		expect(viaBlocks(text)).toEqual(parse(text));
	});

	it("gives a definition of a front-matter document the same reference as the full parse", () => {
		const text = "---\ntype: X\n---\n\nSee [foo].\n\n## B\n\n[foo]: http://x\n";
		expect(viaBlocks(text)).toEqual(parse(text));
	});
});
