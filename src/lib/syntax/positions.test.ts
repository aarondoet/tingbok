/*
 * The position fit: remark-parse gives a list item that ends with an unclosed fenced code block an
 * end offset past the start of the next item. The fit moves such ends back to that start, for list
 * items only. Every other node keeps the offsets the library gave it. The position fill gives the
 * nodes of a link that was found only after the parse the place of the text they replaced.
 */
import type { Root } from "mdast";
import { describe, expect, it } from "vitest";
import { parse } from "./parse.ts";
import { fitSiblingOffsets } from "./positions.ts";

interface Span {
	type: string;
	position?: {
		start: { line: number; column: number; offset: number };
		end: { line: number; column: number; offset: number };
	};
	children?: Span[];
}

/** A node at offsets start..end of `text`, with line and column as the parser would give them. */
function span(
	text: string,
	type: string,
	start: number,
	end: number,
	children: Span[] = [],
): Span {
	const point = (offset: number) => {
		const before = text.slice(0, offset).split(/\r\n|\r|\n/);
		return {
			line: before.length,
			column: (before.at(-1) as string).length + 1,
			offset,
		};
	};
	return { type, position: { start: point(start), end: point(end) }, children };
}

/** A list of items at the given offsets, in a text. */
function listOf(text: string, items: Span[]): Root {
	return {
		type: "root",
		children: [span(text, "list", 0, text.length, items)],
	} as unknown as Root;
}

/** The offsets of every node with a position, in document order, as `type start-end`. */
function offsetsOf(node: unknown, out: string[] = []): string[] {
	const value = node as Span;
	if (value.position !== undefined) {
		out.push(
			`${value.type} ${value.position.start.offset}-${value.position.end.offset}`,
		);
	}
	for (const child of value.children ?? []) {
		offsetsOf(child, out);
	}
	return out;
}

describe("fitSiblingOffsets", () => {
	it("leaves a list whose items do not overlap unchanged", () => {
		const text = "- a\n- b";
		const tree = listOf(text, [
			span(text, "listItem", 0, 3),
			span(text, "listItem", 4, 7),
		]);
		const before = JSON.stringify(tree);
		expect(JSON.stringify(fitSiblingOffsets(tree, text))).toBe(before);
	});

	it("moves the end of an item back to the start of the next item", () => {
		const text = "- abc\n- d";
		const tree = listOf(text, [
			span(text, "listItem", 0, 7),
			span(text, "listItem", 6, 9),
		]);
		expect(offsetsOf(fitSiblingOffsets(tree, text))).toEqual([
			"list 0-9",
			"listItem 0-6",
			"listItem 6-9",
		]);
	});

	it("moves back the descendants that extend past the new end", () => {
		const text = "- ```\n-";
		const tree = listOf(text, [
			span(text, "listItem", 0, 7, [span(text, "code", 2, 7)]),
			span(text, "listItem", 6, 7),
		]);
		expect(offsetsOf(fitSiblingOffsets(tree, text))).toEqual([
			"list 0-7",
			"listItem 0-6",
			"code 2-6",
			"listItem 6-7",
		]);
	});

	it("moves a descendant that starts after the new end to that end", () => {
		const text = "abcdefgh";
		const tree = listOf(text, [
			span(text, "listItem", 0, 8, [span(text, "text", 6, 8)]),
			span(text, "listItem", 4, 8),
		]);
		expect(offsetsOf(fitSiblingOffsets(tree, text))).toEqual([
			"list 0-8",
			"listItem 0-4",
			"text 4-4",
			"listItem 4-8",
		]);
	});

	it("recomputes the line and column of a moved end", () => {
		const text = "- ab\n- cd";
		const tree = listOf(text, [
			span(text, "listItem", 0, 6),
			span(text, "listItem", 5, 9),
		]);
		const fitted = fitSiblingOffsets(tree, text) as unknown as Span;
		const first = fitted.children?.[0]?.children?.[0] as Span;
		expect(first.position?.end).toEqual({ line: 2, column: 1, offset: 5 });
	});

	it("does not move the ends of nodes that are not list items", () => {
		const text = "abcdef";
		const tree = {
			type: "root",
			children: [span(text, "paragraph", 0, 5), span(text, "paragraph", 3, 6)],
		} as unknown as Root;
		expect(offsetsOf(fitSiblingOffsets(tree, text))).toEqual([
			"paragraph 0-5",
			"paragraph 3-6",
		]);
	});

	it("fits a list nested in a list item", () => {
		const text = "- - ```\n  -\n- b";
		const inner = span(text, "list", 2, 11, [
			span(text, "listItem", 2, 11, [span(text, "code", 4, 11)]),
			span(text, "listItem", 9, 11),
		]);
		const tree = listOf(text, [
			span(text, "listItem", 0, 14, [inner]),
			span(text, "listItem", 12, 15),
		]);
		expect(offsetsOf(fitSiblingOffsets(tree, text))).toEqual([
			"list 0-15",
			"listItem 0-12",
			"list 2-11",
			"listItem 2-9",
			"code 4-9",
			"listItem 9-11",
			"listItem 12-15",
		]);
	});

	it("skips an item whose next item has no position", () => {
		const text = "- abc\n- d";
		const tree = listOf(text, [
			span(text, "listItem", 0, 7),
			{ type: "listItem" },
		]);
		expect(offsetsOf(fitSiblingOffsets(tree, text))).toEqual([
			"list 0-9",
			"listItem 0-7",
		]);
	});

	it("skips an item without a position, and moves back a child without a position", () => {
		const text = "- abc\n- d";
		const tree = listOf(text, [
			{ type: "listItem", children: [span(text, "text", 2, 7)] },
			span(text, "listItem", 6, 9, [{ type: "break" }]),
		]);
		expect(offsetsOf(fitSiblingOffsets(tree, text))).toEqual([
			"list 0-9",
			"text 2-7",
			"listItem 6-9",
		]);
	});

	it("moves back an item past a child without a position", () => {
		const text = "- abc\n- d";
		const tree = listOf(text, [
			span(text, "listItem", 0, 7, [
				{ type: "break" },
				span(text, "text", 2, 7),
			]),
			span(text, "listItem", 6, 9),
		]);
		expect(offsetsOf(fitSiblingOffsets(tree, text))).toEqual([
			"list 0-9",
			"listItem 0-6",
			"text 2-6",
			"listItem 6-9",
		]);
	});

	it("leaves a list without children unchanged", () => {
		const text = "- a";
		const tree = {
			type: "root",
			children: [{ type: "list", position: span(text, "list", 0, 3).position }],
		} as unknown as Root;
		expect(offsetsOf(fitSiblingOffsets(tree, text))).toEqual(["list 0-3"]);
	});

	it("moves back an item that has no children", () => {
		const text = "- abc\n- d";
		const tree = listOf(text, [
			{ type: "listItem", position: span(text, "listItem", 0, 7).position },
			span(text, "listItem", 6, 9),
		]);
		expect(offsetsOf(fitSiblingOffsets(tree, text))).toEqual([
			"list 0-9",
			"listItem 0-6",
			"listItem 6-9",
		]);
	});

	it("is idempotent", () => {
		const text = "- ```\n-";
		const tree = listOf(text, [
			span(text, "listItem", 0, 7, [span(text, "code", 2, 7)]),
			span(text, "listItem", 6, 7),
		]);
		const once = JSON.stringify(fitSiblingOffsets(tree, text));
		expect(JSON.stringify(fitSiblingOffsets(tree, text))).toBe(once);
	});

	it("fits the parser's output for list items that end with an unclosed fence", () => {
		const cases: [string, string[]][] = [
			["- ```\n-", ["listItem 0-6", "listItem 6-7"]],
			["- ```\r-", ["listItem 0-6", "listItem 6-7"]],
			["- ```\n\n-", ["listItem 0-7", "listItem 7-8"]],
			["- ```\n- ```\n-", ["listItem 0-6", "listItem 6-12", "listItem 12-13"]],
		];
		for (const [text, expected] of cases) {
			const items = offsetsOf(parse(text)).filter((entry) =>
				entry.startsWith("listItem"),
			);
			expect(items, JSON.stringify(text)).toEqual(expected);
		}
	});

	it("keeps the offsets the parser gives a definition followed by a setext heading", () => {
		const text = '[Foo Bar]: http://y "t"\ntext\n---\n## Heading';
		const definition = offsetsOf(parse(text)).find((entry) =>
			entry.startsWith("definition"),
		);
		expect(definition).toBe("definition 0-23");
	});
});

describe("fillPositions", () => {
	/** Every node with its offsets, as the parser returns them. */
	const placesOf = (text: string) => offsetsOf(parse(text));

	it.each([
		["an escaped mail address", "Ask a\\@example.org today"],
		["an escaped web address", "https\\://example.org"],
		["an address after an entity", "&amp; www.example.org &amp; more"],
		["an address in emphasis", "One *a\\@example.org* two"],
		["an address before a mark", "a\\@example.org **bold** b\\@example.org"],
	])("gives every node of %s a place inside its parent", (_, text) => {
		const visit = (node: Span) => {
			const place = node.position as NonNullable<Span["position"]>;
			let last = place.start.offset;
			for (const child of node.children ?? []) {
				const at = child.position as NonNullable<Span["position"]>;
				expect(at.start.offset).toBeGreaterThanOrEqual(last);
				expect(at.end.offset).toBeGreaterThanOrEqual(at.start.offset);
				expect(at.end.offset).toBeLessThanOrEqual(place.end.offset);
				last = at.end.offset;
				visit(child);
			}
		};
		visit(parse(text) as unknown as Span);
	});

	it("gives the first piece the replaced text and leaves the others empty", () => {
		expect(placesOf("Ask a\\@example.org today **now**")).toEqual([
			"root 0-32",
			"paragraph 0-32",
			"text 0-25",
			"link 25-25",
			"text 25-25",
			"text 25-25",
			"strong 25-32",
			"text 27-30",
		]);
	});

	it("reads an escaped address inside a block", () => {
		const text = "## A\n\n```internal\nAsk a\\@example.org\n```\n";
		const block = (parse(text) as unknown as Span).children?.[1] as Span;
		const paragraph = block.children?.[0] as Span;
		const { start, end } = paragraph.position as NonNullable<Span["position"]>;
		expect(text.slice(start.offset, end.offset)).toBe("Ask a\\@example.org");
		expect(start.line).toBe(4);
	});
});
