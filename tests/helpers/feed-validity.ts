/*
 * Reads an Atom or RSS document with an XML parser that is independent of the code that wrote it, and checks
 * what the formats require (RFC 4287 for Atom, the RSS 2.0 specification with the advice of the RSS board).
 */
import { DOMParser, type Element } from "@xmldom/xmldom";
import { expect } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";

const ATOM = "http://www.w3.org/2005/Atom";

export type ReadEntry = {
	id: string;
	title: string;
	url: string;
	/** The entry's text: HTML, with the XML escaping removed. */
	html: string;
	/** The publish time as the format writes it. */
	time: string;
};

export type ReadFeed = {
	id?: string;
	title: string;
	language: string;
	author?: string;
	self: string;
	site: string;
	updated?: string;
	entries: ReadEntry[];
};

/** The child elements of `parent` named `name` in the namespace (none for RSS's own elements). */
function children(
	parent: Element,
	name: string,
	namespace: string | null,
): Element[] {
	return Array.from(parent.childNodes).filter(
		(node): node is Element =>
			node.nodeType === 1 &&
			(node as Element).localName === name &&
			(node.namespaceURI || null) === namespace,
	);
}

function one(parent: Element, name: string, namespace: string | null): Element {
	const found = children(parent, name, namespace);
	expect(found, `exactly one <${name}> in <${parent.localName}>`).toHaveLength(
		1,
	);
	return found[0]!;
}

/** The text of the one child element `name`, which must not be empty. */
function text(parent: Element, name: string, namespace: string | null): string {
	const value = one(parent, name, namespace).textContent ?? "";
	expect(value.trim(), `<${name}> has text`).not.toBe("");
	return value;
}

/** The address of the one link with the relation; Atom allows one alternate link per media type and language. */
function link(parent: Element, rel: string): string {
	const found = children(parent, "link", ATOM).filter(
		(element) => element.getAttribute("rel") === rel,
	);
	expect(found, `one link with rel="${rel}"`).toHaveLength(1);
	expect(found[0]!.getAttribute("type")).toMatch(/^[a-z]+\/[a-z+]+$/);
	return absolute(found[0]!.getAttribute("href"));
}

function absolute(address: string | null): string {
	expect(new URL(address!).protocol).toMatch(/^https?:$/);
	return address!;
}

function parseXml(xml: string): Element {
	const document = new DOMParser({
		onError: (level, message) => {
			throw new Error(`${level}: ${message}`);
		},
	}).parseFromString(xml, "text/xml");
	return document.documentElement!;
}

function unique(ids: readonly string[]): void {
	expect(new Set(ids).size, "every entry has its own ID").toBe(ids.length);
}

export function readAtom(xml: string): ReadFeed {
	const feed = parseXml(xml);
	expect([feed.localName, feed.namespaceURI]).toEqual(["feed", ATOM]);
	const entries = children(feed, "entry", ATOM).map((entry) => {
		const content = one(entry, "content", ATOM);
		expect(content.getAttribute("type")).toBe("html");
		// HTML content is escaped text, never elements.
		expect(
			Array.from(content.childNodes).every((node) => node.nodeType !== 1),
		).toBe(true);
		const time = text(entry, "updated", ATOM);
		Temporal.Instant.from(time);
		return {
			id: text(entry, "id", ATOM),
			title: text(entry, "title", ATOM),
			url: link(entry, "alternate"),
			html: content.textContent ?? "",
			time,
		};
	});
	unique(entries.map((entry) => entry.id));
	const updated = text(feed, "updated", ATOM);
	Temporal.Instant.from(updated);
	const id = text(feed, "id", ATOM);
	expect(id).toMatch(/^(https?:\/\/|urn:uuid:)/);
	return {
		id,
		title: text(feed, "title", ATOM),
		language: feed.getAttribute("xml:lang")!,
		// The entries name no author, so the feed must.
		author: text(one(feed, "author", ATOM), "name", ATOM),
		self: link(feed, "self"),
		site: link(feed, "alternate"),
		updated,
		entries,
	};
}

const RFC822 =
	/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

export function readRss(xml: string): ReadFeed {
	const rss = parseXml(xml);
	expect([rss.localName, rss.getAttribute("version")]).toEqual(["rss", "2.0"]);
	const channel = one(rss, "channel", null);
	text(channel, "description", null);
	const entries = children(channel, "item", null).map((item) => {
		const guid = one(item, "guid", null);
		expect(guid.getAttribute("isPermaLink")).toBe("false");
		const time = text(item, "pubDate", null);
		expect(time).toMatch(RFC822);
		return {
			id: text(item, "guid", null),
			title: text(item, "title", null),
			url: absolute(text(item, "link", null)),
			html: text(item, "description", null),
			time,
		};
	});
	unique(entries.map((entry) => entry.id));
	return {
		title: text(channel, "title", null),
		language: text(channel, "language", null),
		self: link(channel, "self"),
		site: absolute(text(channel, "link", null)),
		entries,
	};
}
