import { describe, expect, it } from "vitest";
import {
	etagOf,
	feedTokenHash,
	feedUrlsOf,
	matchesEtag,
	newFeedToken,
	sourceKeyOfPath,
	tokenOfFile,
} from "./feed.ts";

describe("feed tokens", () => {
	it("makes 43-character base64url tokens that differ from one another", () => {
		const first = newFeedToken();
		const second = newFeedToken();
		expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(second).not.toBe(first);
	});

	it("stores the SHA-256 of a token, in hex, never the token", () => {
		const token = newFeedToken();
		const hash = feedTokenHash(token);
		expect(hash).toMatch(/^[0-9a-f]{64}$/);
		expect(hash).not.toBe(token);
		expect(feedTokenHash(token)).toBe(hash);
	});

	it("reads the token of a feed file name and refuses anything else", () => {
		const token = newFeedToken();
		expect(tokenOfFile(`${token}.ics`)).toBe(token);
		expect(tokenOfFile(token)).toBeUndefined();
		expect(tokenOfFile(`${token}.ical`)).toBeUndefined();
		expect(tokenOfFile("short.ics")).toBeUndefined();
		expect(tokenOfFile(`${token}/x.ics`)).toBeUndefined();
	});
});

describe("feed addresses", () => {
	it("names the feed under the public URL, with a webcal twin", () => {
		expect(feedUrlsOf("https://tingbok.example.org", "tok")).toEqual({
			url: "https://tingbok.example.org/api/v1/plugins/builtin/calendar/feed/tok.ics",
			webcalUrl:
				"webcal://tingbok.example.org/api/v1/plugins/builtin/calendar/feed/tok.ics",
		});
	});

	it("drops a trailing slash of the public URL and maps plain http to webcal too", () => {
		const { url, webcalUrl } = feedUrlsOf("http://localhost:3000/", "tok");
		expect(url).toBe(
			"http://localhost:3000/api/v1/plugins/builtin/calendar/feed/tok.ics",
		);
		expect(webcalUrl).toBe(
			"webcal://localhost:3000/api/v1/plugins/builtin/calendar/feed/tok.ics",
		);
	});

	it("reads a source key from the plugin and the entity of a source feed path", () => {
		expect(sourceKeyOfPath("builtin:todos", "todo:T-5.ics")).toBe(
			"builtin:todos/todo:T-5",
		);
		expect(sourceKeyOfPath("builtin:todos", "todo:T-5")).toBeUndefined();
		expect(sourceKeyOfPath("builtin:todos", "T-5.ics")).toBeUndefined();
		expect(sourceKeyOfPath("builtin:todos", "todo:a/b.ics")).toBeUndefined();
	});
});

describe("entity tags", () => {
	it("tags a body by its hash, as a strong quoted tag", () => {
		const tag = etagOf("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n");
		expect(tag).toMatch(/^"[0-9a-f]{64}"$/);
		expect(etagOf("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n")).toBe(tag);
		expect(etagOf("other")).not.toBe(tag);
	});

	it("matches an If-None-Match list, a weak tag and the wildcard", () => {
		const tag = '"abc"';
		expect(matchesEtag(null, tag)).toBe(false);
		expect(matchesEtag('"abc"', tag)).toBe(true);
		expect(matchesEtag('"x", "abc"', tag)).toBe(true);
		expect(matchesEtag('W/"abc"', tag)).toBe(true);
		expect(matchesEtag("*", tag)).toBe(true);
		expect(matchesEtag('"xyz"', tag)).toBe(false);
	});
});
