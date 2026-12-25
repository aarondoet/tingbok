/* How a feed is answered: a public document with an entity tag that a cache may keep for a short while. */
import { createHash } from "node:crypto";

/** The time the public page of a protocol may be cached as well. */
const CACHE_CONTROL = "public, max-age=60";

export function etagOf(body: string): string {
	return `"${createHash("sha256").update(body).digest("base64url")}"`;
}

/** Whether an `If-None-Match` header names the tag. The comparison is weak, as RFC 9110 asks for a GET. */
export function matchesEtag(header: string | null, etag: string): boolean {
	return (header ?? "")
		.split(",")
		.map((tag) => tag.trim().replace(/^W\//, ""))
		.some((tag) => tag === "*" || tag === etag);
}

export function feedResponse(
	body: string,
	{ mediaType, headers }: { mediaType: string; headers: Headers },
): Response {
	const etag = etagOf(body);
	const caching = { etag, "cache-control": CACHE_CONTROL };
	if (matchesEtag(headers.get("if-none-match"), etag)) {
		return new Response(null, { status: 304, headers: caching });
	}
	return new Response(body, {
		headers: { ...caching, "content-type": `${mediaType}; charset=utf-8` },
	});
}
