import { describe, expect, it } from "vitest";
import {
	anchorsOf,
	generatedParts,
	headingAt,
	headingsOf,
	linksOf,
	pageLink,
	parseDoc,
	readDoc,
	sameStructure,
	sharedAnchors,
	textOf,
} from "./source.ts";

const page = (frontMatter: string, body = "# Title\n") =>
	`---\n${frontMatter}\n---\n${body}`;
const h = (text: string, level = 2) => ({ level, text });

describe("readDoc", () => {
	it("reads the front matter and the body", () => {
		expect(
			readDoc(
				page("title: Webhooks\norder: 50\naudience: admin", "# Webhooks\nText"),
				"webhooks",
			),
		).toEqual({
			title: "Webhooks",
			order: 50,
			audience: "admin",
			body: "# Webhooks\nText",
			issues: [],
		});
	});

	it("falls back to the first heading, the last place and the users, and names the keys", () => {
		expect(readDoc("# The *budget*\n\nText", "budget")).toEqual({
			title: "The budget",
			order: 1000,
			audience: "user",
			body: "# The *budget*\n\nText",
			issues: ["title", "order", "audience"],
		});
	});

	it("falls back to the file's name without a heading", () => {
		expect(readDoc("Text", "budget").title).toBe("budget");
	});

	it("keeps the valid keys next to an invalid one", () => {
		expect(
			readDoc(page("title: Budget\norder: 3\naudience: everyone"), "budget"),
		).toMatchObject({
			title: "Budget",
			order: 3,
			audience: "user",
			issues: ["audience"],
		});
		expect(
			readDoc(page("order: soon\naudience: developer"), "budget"),
		).toMatchObject({
			title: "Title",
			order: 1000,
			audience: "developer",
			issues: ["title", "order"],
		});
	});

	it.each(["- a list", "just text", "a: [", "null"])(
		"treats the front matter %j as empty",
		(frontMatter) => {
			expect(readDoc(page(frontMatter), "x").issues).toHaveLength(3);
		},
	);
});

describe("headings and anchors", () => {
	it("lists the headings below the title; those in code are text", () => {
		expect(
			headingsOf(
				parseDoc("# T\n\n## One `two`\n\n```todo\n## no\n```\n\n### Three"),
			),
		).toEqual([h("One two"), h("Three", 3)]);
	});

	it("reads a node without text as empty", () => {
		expect(textOf({ children: [{ value: "a" }, { type: "break" }] })).toBe("a");
	});

	it("writes anchors as GitHub does, and numbers a repeated one", () => {
		expect(
			anchorsOf([h("Währungen & Kurse"), h("Events"), h("Events")]),
		).toEqual(["währungen--kurse", "events", "events-1"]);
	});

	it("gives a rule's ID the anchor of its help link", () => {
		expect(anchorsOf([h("core/heading-jump", 3)])[0]).not.toContain("/");
		expect(anchorsOf([h("builtin:todos/past-due", 3)])[0]).toMatch(/past-due$/);
	});

	it("finds the heading of a fragment, also an encoded one, and none for a malformed one", () => {
		const headings = [h("Kurse"), h("Währungen")];
		expect(headingAt(headings, "w%C3%A4hrungen")).toBe(1);
		expect(headingAt(headings, "währungen")).toBe(1);
		expect(headingAt(headings, "none")).toBe(-1);
		expect(headingAt(headings, "50%")).toBe(-1);
	});

	it("shares the English anchors only between pages with the same headings", () => {
		const en = [h("Events"), h("Signing", 3)];
		const de = [h("Ereignisse"), h("Signieren", 3)];
		expect(sharedAnchors(de, en)).toEqual(["events", "signing"]);
		expect(sameStructure(de, [h("Events"), h("Signing")])).toBe(false);
		expect(sharedAnchors(de, [h("Events")])).toEqual([
			"ereignisse",
			"signieren",
		]);
	});
});

describe("links and generated parts", () => {
	it("reads a link to a page of the folder", () => {
		expect(pageLink("webhooks.md")).toEqual({ page: "webhooks", anchor: "" });
		expect(pageLink("./webhooks.md#events")).toEqual({
			page: "webhooks",
			anchor: "events",
		});
		expect(pageLink("../README.md")).toBeUndefined();
		expect(pageLink("https://example.org/a.md")).toBeUndefined();
	});

	it("lists every link of a page in order", () => {
		expect(
			linksOf(parseDoc("[a](a.md) and **[b](#b)**\n\n- [c](https://c.org)")),
		).toEqual(["a.md", "#b", "https://c.org"]);
	});

	it("lists the generated parts a page asks for", () => {
		expect(
			generatedParts(
				"<!-- generated:a-b -->\n<!-- note -->\n<!-- generated:c -->",
			),
		).toEqual(["a-b", "c"]);
	});
});
