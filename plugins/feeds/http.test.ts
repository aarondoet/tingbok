import { describe, expect, it } from "vitest";
import { etagOf, feedResponse, matchesEtag } from "./http.ts";

describe("matchesEtag", () => {
	const etag = etagOf("body");

	it("finds the tag in a list, weak or strong, and takes the asterisk", () => {
		expect(matchesEtag(etag, etag)).toBe(true);
		expect(matchesEtag(`"other", W/${etag}`, etag)).toBe(true);
		expect(matchesEtag("*", etag)).toBe(true);
	});

	it("does not match another tag or no header", () => {
		expect(matchesEtag('"other"', etag)).toBe(false);
		expect(matchesEtag(null, etag)).toBe(false);
		expect(etagOf("other")).not.toBe(etag);
	});
});

describe("feedResponse", () => {
	const answer = (headers: Record<string, string> = {}) =>
		feedResponse("<feed/>", {
			mediaType: "application/atom+xml",
			headers: new Headers(headers),
		});

	it("answers the document with its tag, and may be cached for a minute", async () => {
		const response = answer();
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe(
			"application/atom+xml; charset=utf-8",
		);
		expect(response.headers.get("cache-control")).toBe("public, max-age=60");
		expect(await response.text()).toBe("<feed/>");
	});

	it("answers 304 without a body to who has it already", async () => {
		const etag = answer().headers.get("etag")!;
		const response = answer({ "if-none-match": etag });
		expect(response.status).toBe(304);
		expect(response.headers.get("etag")).toBe(etag);
		expect(await response.text()).toBe("");
	});
});
