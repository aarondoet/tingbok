import { describe, expect, it } from "vitest";
import { type DocsSearchEntry, searchDocs } from "./search.ts";

const entry = (
	href: string,
	page: string,
	heading: string | undefined,
	text: string,
): DocsSearchEntry => ({ href, page, heading, text });

const entries = [
	entry("/a", "Editors", undefined, "Writing a webhook by hand."),
	entry("/b#x", "Editors", "Webhook blocks", "Text."),
	entry("/c", "Webhooks", undefined, "Events for other systems."),
	entry("/d", "Öffentliche Fassung", "Über Änderungen", "Nichts."),
];
const hrefs = (query: string, limit?: number) =>
	searchDocs(entries, query, limit).map(({ href }) => href);

describe("searchDocs", () => {
	it("ranks the page's title before a heading before the text", () => {
		expect(hrefs("webhook")).toEqual(["/c", "/b#x", "/a"]);
	});

	it("needs every word of the query, anywhere in the section", () => {
		expect(hrefs("webhook events")).toEqual(["/c"]);
		expect(hrefs("webhook nothing")).toEqual([]);
	});

	it("ignores case and accents", () => {
		expect(hrefs("ANDERUNGEN offentliche")).toEqual(["/d"]);
		expect(hrefs("Änderungen")).toEqual(["/d"]);
	});

	it("finds nothing for an empty query", () => {
		expect(hrefs("  ")).toEqual([]);
	});

	it("gives at most the asked number of hits, twenty by default", () => {
		expect(hrefs("webhook", 2)).toEqual(["/c", "/b#x"]);
		const many = Array.from({ length: 30 }, (_, i) =>
			entry(`/${i}`, "Page", undefined, "word"),
		);
		expect(searchDocs(many, "word")).toHaveLength(20);
	});

	it("shows the text around the first match, cut at words", () => {
		const text = `${"before ".repeat(20)}needle ${"after ".repeat(40)}`.trim();
		const [hit] = searchDocs([entry("/a", "P", "H", text)], "needle");
		expect(hit!.excerpt).toMatch(/^… before .*needle after .* …$/);
		expect(hit!.excerpt.length).toBeLessThan(170);
		expect(hit).toMatchObject({ href: "/a", page: "P", heading: "H" });
	});

	it("shows a short text whole", () => {
		expect(searchDocs(entries, "events")[0]!.excerpt).toBe(
			"Events for other systems.",
		);
	});
});
