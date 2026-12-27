/*
 * Writes a feed as Atom 1.0 (RFC 4287) or RSS 2.0. Both carry the same entries with the same IDs. An entry's text
 * is a small piece of HTML, escaped as both formats ask for: a paragraph and a list, or what a plugin wrote.
 */
import type { Temporal } from "@tingbok/plugin-sdk/time";
import type { EntryContent } from "./types.ts";

export type FeedItem = EntryContent & {
	/** An IRI: the entry keeps it when the title, the address or the text changes. */
	id: string;
	publishedAt: Temporal.Instant;
};

export type Feed = {
	/** An IRI that never changes for this feed. */
	id: string;
	title: string;
	description: string;
	/** Who publishes the entries: the site. */
	author: string;
	language: string;
	/** The site's address. */
	siteUrl: string;
	/** The feed's own address. */
	selfUrl: string;
	/** Newest first. */
	items: readonly FeedItem[];
};

const ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

/** What XML 1.0 cannot hold, not even escaped: most control characters, half surrogates and two non-characters. */
const NOT_XML =
	/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;

export const escapeXml = (text: string): string =>
	text.replace(NOT_XML, "").replace(/[&<>"']/g, (char) => ESCAPES[char]!);

const element = (name: string, text: string, attributes = ""): string =>
	`<${name}${attributes}>${escapeXml(text)}</${name}>`;

/** The text of an entry as HTML. RSS asks for one, so an entry without a text repeats its title. */
export function contentHtml({
	title,
	summary = "",
	items = [],
	html,
}: EntryContent): string {
	if (html !== undefined && html.trim() !== "") return html;
	const list = items.map((item) => element("li", item)).join("");
	return (
		(summary === "" ? "" : element("p", summary)) +
			(list === "" ? "" : `<ol>${list}</ol>`) || element("p", title)
	);
}

/** The time of a feed that lists nothing: Atom asks for one, and it must not change from one request to the next. */
const NOTHING_YET = "1970-01-01T00:00:00Z";

export function atomXml(feed: Feed): string {
	const entries = feed.items.map((item) =>
		[
			"<entry>",
			element("id", item.id),
			element("title", item.title),
			element("updated", item.publishedAt.toString()),
			`<link rel="alternate" type="text/html" href="${escapeXml(item.url)}"/>`,
			element("content", contentHtml(item), ' type="html"'),
			"</entry>",
		].join(""),
	);
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		`<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${feed.language}">`,
		element("id", feed.id),
		element("title", feed.title),
		element("subtitle", feed.description),
		element("updated", feed.items[0]?.publishedAt.toString() ?? NOTHING_YET),
		`<author>${element("name", feed.author)}</author>`,
		`<link rel="self" type="application/atom+xml" href="${escapeXml(feed.selfUrl)}"/>`,
		`<link rel="alternate" type="text/html" href="${escapeXml(feed.siteUrl)}"/>`,
		...entries,
		"</feed>",
		"",
	].join("\n");
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];

/** An instant as RSS writes it (RFC 822 with a four-digit year): always in English and in GMT. */
export function rfc822(instant: Temporal.Instant): string {
	const at = instant.toZonedDateTimeISO("UTC");
	const day = String(at.day).padStart(2, "0");
	const time = at.toPlainTime().toString({ smallestUnit: "second" });
	return `${DAYS[at.dayOfWeek - 1]}, ${day} ${MONTHS[at.month - 1]} ${at.year} ${time} GMT`;
}

export function rssXml(feed: Feed): string {
	const items = feed.items.map((item) =>
		[
			"<item>",
			element("title", item.title),
			element("link", item.url),
			element("guid", item.id, ' isPermaLink="false"'),
			element("pubDate", rfc822(item.publishedAt)),
			element("description", contentHtml(item)),
			"</item>",
		].join(""),
	);
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>',
		element("title", feed.title),
		element("link", feed.siteUrl),
		element("description", feed.description),
		element("language", feed.language),
		`<atom:link rel="self" type="application/rss+xml" href="${escapeXml(feed.selfUrl)}"/>`,
		...items,
		"</channel></rss>",
		"",
	].join("\n");
}
