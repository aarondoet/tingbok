/*
 * The plain text of a Markdown text, for search and other projections: Markdown syntax, fence markers
 * and YAML keys are removed; YAML values, block bodies, link texts and image alternatives are kept;
 * the texts of level-2 to level-4 headings are returned apart, as `headings`.
 *
 * Built on the shared parser (`parse`), so the text that search indexes is the text the editors show.
 * Pure: no I/O and no `Date`.
 */
import type { Root } from "mdast";
import { parse } from "./parse.ts";

/** The result: the headings (H2 to H4) and the rest of the text, both plain. */
export interface PlainText {
	headings: string;
	body: string;
}

/** A node as the walk sees it: the mdast types, plus the raw nodes of a failed parse. */
interface Node {
	type: string;
	value?: unknown;
	depth?: unknown;
	alt?: unknown;
	children?: Node[];
}

/** A YAML line `key: value`: the key goes, the value stays. */
const YAML_KEY = /^\s*(?:-\s+)?[A-Za-z_][\w.-]*\s*:(?:\s+|$)/;

/** The lines of a fence's text that are YAML front matter, then the Markdown body after its closing `---`. */
function splitFrontMatter(text: string): { yaml: string[]; body: string } {
	const lines = text.split("\n");
	if (lines[0]?.trim() !== "---") return { yaml: [], body: text };
	const close = lines.indexOf("---", 1);
	if (close === -1) return { yaml: [], body: text };
	return {
		yaml: lines.slice(1, close),
		body: lines.slice(close + 1).join("\n"),
	};
}

/** The text of inline nodes, joined without separators: a paragraph's words stay together. */
function inlineText(node: Node): string {
	if (node.type === "html") return "";
	if (node.type === "image") {
		return typeof node.alt === "string" ? node.alt : "";
	}
	if (
		node.type === "text" ||
		node.type === "inlineCode" ||
		node.type === "raw"
	) {
		return typeof node.value === "string" ? node.value : "";
	}
	return (node.children ?? []).map(inlineText).join("");
}

/** The plain text of one block-level node, into the headings or the body. */
function textOf(node: Node, out: { headings: string[]; body: string[] }): void {
	switch (node.type) {
		case "html":
		case "yaml":
			return;
		case "heading": {
			const text = inlineText(node).trim();
			if (text === "") return;
			if (
				typeof node.depth === "number" &&
				node.depth >= 2 &&
				node.depth <= 4
			) {
				out.headings.push(text);
			} else {
				out.body.push(text);
			}
			return;
		}
		case "paragraph": {
			const text = inlineText(node).trim();
			if (text !== "") out.body.push(text);
			return;
		}
		case "code": {
			// A fence's text is read as Markdown: a block type's body is Markdown, and a plain
			// code fence loses its syntax markers here as well.
			const { yaml, body } = splitFrontMatter(String(node.value ?? ""));
			const keep = yaml
				.map((line) => line.replace(YAML_KEY, "").trim())
				.filter((line) => line !== "");
			const inner = plainOf(body);
			if (inner.headings !== "") out.headings.push(inner.headings);
			const pieces = [...keep, inner.body].filter((piece) => piece !== "");
			if (pieces.length > 0) out.body.push(pieces.join("\n"));
			return;
		}
		case "raw":
			// A failed parse: the whole text is one raw node at the top level.
			if (typeof node.value === "string" && node.value !== "") {
				out.body.push(node.value);
			}
			return;
		default:
			for (const child of node.children ?? []) textOf(child, out);
	}
}

function plainOf(markdown: string): PlainText {
	const tree = parse(markdown) as Root as unknown as Node;
	const out = { headings: [] as string[], body: [] as string[] };
	for (const child of tree.children ?? []) textOf(child, out);
	return {
		headings: out.headings.join("\n"),
		body: out.body.join("\n"),
	};
}

/** The plain text of a Markdown text: its headings (H2 to H4) and its body. Never throws. */
export function toPlainText(markdown: string): PlainText {
	return plainOf(markdown);
}
