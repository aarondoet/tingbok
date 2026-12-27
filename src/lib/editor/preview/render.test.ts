import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blocksOf } from "#lib/editor/bridge/projection.ts";
import { redactInternal } from "#lib/syntax/access.ts";
import { parse } from "#lib/syntax/parse.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import * as v from "valibot";
import { htmlOfNodes, previewBlocks } from "./render.ts";

/** The HTML of an HTML block of the preview. */
function htmlOf(block: unknown): string {
	return htmlOfNodes((block as { nodes: never }).nodes);
}

const CORPUS = fileURLToPath(
	new URL("../../../../tests/fixtures/protocols", import.meta.url),
);

/** Every Markdown file of the fixture corpus, in a stable order. */
function corpusFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((entry) => {
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) return corpusFiles(path);
		return entry.endsWith(".md") ? [path] : [];
	});
}

const files = corpusFiles(CORPUS);

describe("previewBlocks", () => {
	it("has one block per top-level node of the parse, at the same span", () => {
		expect(files.length).toBeGreaterThan(0);
		for (const file of files) {
			const text = readFileSync(file, "utf8");
			const children = parse(text).children;
			const blocks = previewBlocks(text);
			expect(blocks.length, file).toBe(children.length);
			blocks.forEach((block, index) => {
				const position = children[index]!.position!;
				expect(block.start, file).toBe(position.start.offset);
				expect(block.end, file).toBe(position.end.offset);
			});
		}
	});

	it("lines up with the projection the fold model reads, block for block", () => {
		for (const file of files) {
			const text = readFileSync(file, "utf8");
			if (parse(text).children.length === 0) continue;
			const blocks = previewBlocks(text);
			const projected = blocksOf(text);
			expect(blocks.length, file).toBe(projected.length);
			blocks.forEach((block, index) => {
				expect(block.start, file).toBe(projected[index]!.start);
				expect(block.end, file).toBe(projected[index]!.end);
			});
		}
	});

	it("shows the heading level and title of each heading, as plain text", () => {
		const blocks = previewBlocks("## Budget *2026*\n\n### Sub `x`\n");
		expect(blocks).toMatchObject([
			{ kind: "heading", level: 2, title: "Budget 2026" },
			{ kind: "heading", level: 3, title: "Sub x" },
		]);
	});

	it("names the agenda items by their anchors, and no other heading", () => {
		const headings = previewBlocks("## Budget\n\n### Sub\n\n## Budget\n");
		const anchors = headings.map(
			(block) => (block as { anchor?: string }).anchor,
		);
		expect(anchors[0]).toBe("budget");
		expect(anchors[1]).toBeUndefined();
		expect(anchors[2]).toBeDefined();
		expect(anchors[2]).not.toBe("budget");
	});

	it("shows the title of a heading with an image as the text it has", () => {
		const [heading] = previewBlocks("## Logo ![mark](mark.png)\n");
		expect(heading).toMatchObject({ kind: "heading", level: 2 });
		expect((heading as { title: string }).title).toMatch(/^Logo/);
	});

	it("hides the front matter", () => {
		const [first] = previewBlocks("---\ntitle: Board\n---\n\nText\n");
		expect(first).toMatchObject({ kind: "hidden", start: 0 });
	});

	it("renders Markdown to sanitised HTML", () => {
		const [paragraph] = previewBlocks("Hello **world**\n");
		expect(paragraph).toMatchObject({ kind: "html" });
		expect(htmlOf(paragraph)).toBe("<p>Hello <strong>world</strong></p>");
	});

	it("never lets script, event handlers or raw HTML through", () => {
		const blocks = previewBlocks(
			'<script>alert(1)</script>\n\n<img src=x onerror="alert(2)">\n\n[link](javascript:alert(3))\n',
		);
		const html = blocks
			.map((block) => (block.kind === "html" ? htmlOf(block) : ""))
			.join("");
		expect(html).not.toMatch(/script|onerror|javascript:/i);
	});

	it("shows mentions, tags and wiki links as written", () => {
		const [paragraph] = previewBlocks("Ask @anna about #budget and [[X-1]]\n");
		expect(paragraph).toMatchObject({ kind: "html" });
		const html = htmlOf(paragraph);
		expect(html).toContain("<span>@anna</span>");
		expect(html).toContain("<span>#budget</span>");
		expect(html).toContain("<span>[[X-1]]</span>");
	});

	it("shows a block of an unregistered type as code", () => {
		const [block] = previewBlocks("```unknown\nbody\n```\n");
		expect(block).toMatchObject({ kind: "html" });
		expect(htmlOf(block)).toContain("<pre>");
	});

	it("hands a registered block its lang, source, attributes and body", () => {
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
		const text = [
			"```todo",
			"---",
			"status: done",
			"---",
			"Call the venue",
			"```",
			"",
		].join("\n");
		expect(previewBlocks(text, registry.parseOptions)[0]).toMatchObject({
			kind: "block",
			lang: "todo",
			source: text.trimEnd(),
			attributes: { status: "done" },
			body: "Call the venue",
		});
	});

	it("keeps the content of a registered block nested in a list", () => {
		const registry = createSyntaxRegistry([
			{
				pluginId: "test:todos",
				contribution: {
					lang: "todo",
					bare: "markdown",
					body: "markdown",
					schema: v.object({}),
				},
			},
		]);
		const text = "- item\n\n  ```todo\n  nested body\n  ```\n";
		const [list] = previewBlocks(text, registry.parseOptions);
		expect(htmlOf(list)).toContain("nested body");
	});

	it("gives a raw-text block its body as text", () => {
		const registry = createSyntaxRegistry([
			{
				pluginId: "test:raw",
				contribution: {
					lang: "raw",
					bare: "text",
					body: "text",
					schema: v.object({}),
				},
			},
		]);
		const text = "```raw\nplain | body\n```\n";
		expect(previewBlocks(text, registry.parseOptions)[0]).toMatchObject({
			kind: "block",
			body: "plain | body",
		});
	});

	it("gives a registered block with invalid front matter no attributes", () => {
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
		const text = "```todo\n---\n: : broken\n---\nBody\n```\n";
		expect(previewBlocks(text, registry.parseOptions)[0]).toMatchObject({
			kind: "block",
			attributes: {},
		});
	});

	it("gives an internal part its own blocks, and other blocks none", () => {
		const text =
			"````internal\nBefore\n\n```todo\nBuy nails\n```\n````\n\n```todo\nx\n```\n";
		const registry = createSyntaxRegistry([
			{
				pluginId: "builtin:todos",
				contribution: {
					lang: "todo",
					body: "markdown",
					schema: v.looseObject({}),
					nesting: { inside: { allow: ["core/internal"] } },
				},
			},
		]);
		const [internal, todo] = previewBlocks(text, registry.parseOptions);
		expect(internal).toMatchObject({
			lang: "internal",
			children: [
				{ kind: "html" },
				{ kind: "block", lang: "todo", body: "Buy nails" },
			],
		});
		expect(todo).not.toHaveProperty("children");
		// The public version has a placeholder without content.
		expect(
			previewBlocks(redactInternal(text), registry.parseOptions)[0],
		).toMatchObject({ lang: "internal", children: [] });
	});

	it("shows the public version as the redacted text (View as public)", () => {
		const text =
			"## Plan\n\nPublic line\n\n## Secret {internal}\n\nTOP-SECRET-LINE\n";
		const internal = previewBlocks(text).map((block) => JSON.stringify(block));
		expect(internal.join("")).toContain("TOP-SECRET-LINE");
		const publicBlocks = previewBlocks(redactInternal(text));
		expect(JSON.stringify(publicBlocks)).not.toContain("TOP-SECRET-LINE");
		expect(publicBlocks).toEqual(previewBlocks(redactInternal(text)));
	});

	it("returns no blocks for an empty text", () => {
		expect(previewBlocks("")).toEqual([]);
	});
});
