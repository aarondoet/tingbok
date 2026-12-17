/*
 * The plain text of trees the parser does not produce in practice: a text that cannot be read (the parser's
 * raw node holds the whole text, kept as body text) and nodes with missing or unexpected values, which the
 * walk must skip rather than throw on. The parser is mocked here, so these trees are fed in directly.
 */
import { describe, expect, it, vi } from "vitest";
import { parse } from "./parse.ts";
import { toPlainText } from "./plain-text.ts";

vi.mock("./parse.ts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("./parse.ts")>();
	return { ...actual, parse: vi.fn(actual.parse) };
});

function rawRoot(value: unknown) {
	return {
		type: "root",
		children: [{ type: "raw", value, error: "unreadable" }],
	} as never;
}

function treeOf(children: unknown[] | undefined) {
	return { type: "root", children } as never;
}

describe("toPlainText of trees the parser never produces", () => {
	it("skips an image whose alternative text is not a string", () => {
		vi.mocked(parse).mockReturnValueOnce(
			treeOf([{ type: "paragraph", children: [{ type: "image", alt: 3 }] }]),
		);
		expect(toPlainText("x")).toEqual({ headings: "", body: "" });
	});

	it("skips a text node whose value is not a string and an empty paragraph", () => {
		vi.mocked(parse).mockReturnValueOnce(
			treeOf([
				{ type: "paragraph", children: [{ type: "text", value: 3 }] },
				{ type: "paragraph", children: [] },
			]),
		);
		expect(toPlainText("x")).toEqual({ headings: "", body: "" });
	});

	it("reads a fence without a value as an empty body", () => {
		vi.mocked(parse).mockReturnValueOnce(treeOf([{ type: "code" }]));
		expect(toPlainText("x")).toEqual({ headings: "", body: "" });
	});

	it("returns empty texts for a root without children", () => {
		vi.mocked(parse).mockReturnValueOnce(treeOf(undefined));
		expect(toPlainText("x")).toEqual({ headings: "", body: "" });
	});
});

describe("toPlainText of a text the parser cannot read", () => {
	it("keeps the whole raw text as body text", () => {
		vi.mocked(parse).mockReturnValueOnce(rawRoot("Unreadable *text*."));
		expect(toPlainText("Unreadable *text*.")).toEqual({
			headings: "",
			body: "Unreadable *text*.",
		});
	});

	it("drops an empty raw text", () => {
		vi.mocked(parse).mockReturnValueOnce(rawRoot(""));
		expect(toPlainText("")).toEqual({ headings: "", body: "" });
	});

	it("drops a raw node whose value is not a string", () => {
		vi.mocked(parse).mockReturnValueOnce(rawRoot(42));
		expect(toPlainText("x")).toEqual({ headings: "", body: "" });
	});
});
