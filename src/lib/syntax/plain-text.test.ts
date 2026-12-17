/*
 * The plain text of a Markdown text: syntax goes, text stays, and H2 to H4 headings come apart.
 */
import { describe, expect, it } from "vitest";
import { toPlainText } from "./plain-text.ts";

describe("toPlainText", () => {
	it("keeps the words of paragraphs and drops the Markdown syntax", () => {
		const { headings, body } = toPlainText(
			"Get a **quote** from the *printer*, see [the list](https://example.test) and `code`.",
		);
		expect(headings).toBe("");
		expect(body).toBe("Get a quote from the printer, see the list and code.");
	});

	it("returns H2 to H4 headings as headings and other headings as body", () => {
		const { headings, body } = toPlainText(
			"# Title\n\n## First item\n\n### Sub item\n\n#### Deeper\n\n##### Five\n\nText.",
		);
		expect(headings).toBe("First item\nSub item\nDeeper");
		expect(body).toBe("Title\nFive\nText.");
	});

	it("keeps the images' alternative texts", () => {
		expect(toPlainText("![A chart of costs](chart.png)").body).toBe(
			"A chart of costs",
		);
	});

	it("removes the fence markers and the YAML keys of a block, keeping its values and body", () => {
		const { body } = toPlainText(
			"```todo\n---\nid: T-17\nstatus: waiting\n- assignees: anna\n---\nGet a **quote**.\n```",
		);
		expect(body).toBe("T-17\nwaiting\nanna\nGet a quote.");
	});

	it("reads a plain code fence as Markdown, so its markers go", () => {
		expect(toPlainText("```\nplain *code*\n```").body).toBe("plain code");
	});

	it("moves headings inside a fence's body to the headings", () => {
		const { headings, body } = toPlainText(
			"```motion\n---\nstatus: proposed\n---\n## Inner heading\nBody text.\n```",
		);
		expect(headings).toBe("Inner heading");
		expect(body).toBe("proposed\nBody text.");
	});

	it("drops the raw HTML of a comment such as a lint suppression", () => {
		expect(toPlainText("<!-- lint-ignore -->\nKept.").body).toBe("Kept.");
	});

	it("returns empty texts for an empty input", () => {
		expect(toPlainText("")).toEqual({ headings: "", body: "" });
	});

	it("skips a fence whose body is empty", () => {
		expect(toPlainText("```todo\n---\n---\n```")).toEqual({
			headings: "",
			body: "",
		});
	});

	it("drops inline HTML and keeps the words around it", () => {
		expect(toPlainText("Keep <b>bold</b> words.").body).toBe(
			"Keep bold words.",
		);
	});

	it("skips an empty heading", () => {
		expect(toPlainText("##\n\nText.")).toEqual({ headings: "", body: "Text." });
	});

	it("treats a fence whose front matter never closes as body text", () => {
		expect(toPlainText("```todo\n---\nid: T-17\nGet a quote.\n```")).toEqual({
			headings: "",
			body: "id: T-17\nGet a quote.",
		});
	});
});
