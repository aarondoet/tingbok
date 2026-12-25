import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import { readAtom, readRss } from "../../tests/helpers/feed-validity.ts";
import {
	atomXml,
	contentHtml,
	escapeXml,
	type Feed,
	rfc822,
	rssXml,
} from "./xml.ts";

const ITEM = {
	id: "0198c000-0000-7000-8000-000000000001",
	url: "https://t.example.org/p/bm/bm-2026-03-02?a=1&b=2",
	title: 'Budget & "shed" <2026>',
	date: "2 March 2026",
	publishedAt: Temporal.Instant.from("2026-03-05T08:09:10.123456Z"),
	agenda: ["Welcome", "Fees <b>& more</b>"],
};

const FEED: Feed = {
	id: "urn:uuid:0198c000-0000-7000-8000-00000000000a",
	title: "Council & friends: published protocols",
	description: "Newly published protocols, the latest first.",
	author: "Council & friends",
	language: "en",
	siteUrl: "https://t.example.org/",
	selfUrl: "https://t.example.org/feed.xml",
	items: [
		ITEM,
		{ ...ITEM, id: "0198c000-0000-7000-8000-000000000002", agenda: [] },
	],
};

describe("both formats", () => {
	it.each([
		["Atom", atomXml, readAtom, "2026-03-05T08:09:10.123456Z"],
		["RSS", rssXml, readRss, "Thu, 05 Mar 2026 08:09:10 GMT"],
	] as const)(
		"%s is valid and gives back what went in",
		(_, write, read, time) => {
			const found = read(write(FEED));
			expect(found).toMatchObject({
				title: FEED.title,
				language: "en",
				self: FEED.selfUrl,
				site: FEED.siteUrl,
			});
			expect(found.entries).toEqual([
				{
					id: `urn:uuid:${ITEM.id}`,
					title: ITEM.title,
					url: ITEM.url,
					html: "<p>2 March 2026</p><ol><li>Welcome</li><li>Fees &lt;b&gt;&amp; more&lt;/b&gt;</li></ol>",
					time,
				},
				expect.objectContaining({ html: "<p>2 March 2026</p>" }),
			]);
		},
	);

	it.each([
		["Atom", atomXml, readAtom],
		["RSS", rssXml, readRss],
	] as const)(
		"%s is valid without an entry, and always the same",
		(_, write, read) => {
			const empty = write({ ...FEED, items: [] });
			expect(read(empty).entries).toEqual([]);
			expect(write({ ...FEED, items: [] })).toBe(empty);
		},
	);
});

describe("Atom", () => {
	it("names its author and is as new as its newest entry", () => {
		expect(readAtom(atomXml(FEED))).toMatchObject({
			id: FEED.id,
			author: "Council & friends",
			updated: "2026-03-05T08:09:10.123456Z",
		});
	});
});

describe("escapeXml", () => {
	it("escapes the five special characters and leaves out what XML cannot hold", () => {
		expect(escapeXml(`<a href="x">&'`)).toBe(
			"&lt;a href=&quot;x&quot;&gt;&amp;&#39;",
		);
		expect(escapeXml("a\u0000\u000B\uD800\uFFFFb\tc\n😀")).toBe("ab\tc\n😀");
	});
});

describe("contentHtml", () => {
	it("escapes the titles, so that none of them is markup", () => {
		expect(contentHtml({ ...ITEM, agenda: ["<script>x</script>"] })).toBe(
			"<p>2 March 2026</p><ol><li>&lt;script&gt;x&lt;/script&gt;</li></ol>",
		);
	});
});

describe("rfc822", () => {
	it("is in GMT with English names, two-digit days and whole seconds", () => {
		expect(rfc822(Temporal.Instant.from("2026-12-06T23:00:00Z"))).toBe(
			"Sun, 06 Dec 2026 23:00:00 GMT",
		);
	});
});
