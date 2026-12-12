import { describe, expect, it } from "vitest";
import {
	handleConditional,
	notModifiedIfMatches,
	publicPageEtag,
	type PublicPageValidator,
} from "./etag.ts";

const base: PublicPageValidator = {
	body: { title: "Board", text: "## Agenda" },
	indexing: "index",
	settingsVersion: 3,
	locale: "en",
	signedIn: false,
};

describe("publicPageEtag", () => {
	it("is the same for the same page and different when anything the page shows differs", () => {
		const tag = publicPageEtag(base);
		expect(publicPageEtag({ ...base })).toBe(tag);
		expect(tag).toMatch(/^"[A-Za-z0-9_-]+"$/);
		for (const changed of [
			{ body: { title: "Other" } },
			{ indexing: "noindex" as const },
			{ settingsVersion: 4 },
			{ locale: "de" },
			{ signedIn: true },
		]) {
			expect(publicPageEtag({ ...base, ...changed })).not.toBe(tag);
		}
	});
});

function response(init: ResponseInit & { etag?: string } = {}): Response {
	const headers = new Headers(init.headers);
	if (init.etag !== undefined) headers.set("etag", init.etag);
	return new Response("<html></html>", { status: init.status ?? 200, headers });
}

function request(method: string, ifNoneMatch?: string): Request {
	const headers = new Headers();
	if (ifNoneMatch !== undefined) headers.set("if-none-match", ifNoneMatch);
	return new Request("https://example.org/p/board/a", { method, headers });
}

describe("notModifiedIfMatches", () => {
	const etag = '"abc"';

	it("answers 304 with the headers when the request has the tag, weak or among others", async () => {
		for (const header of [etag, `W/${etag}`, `"x", ${etag}`, "*"]) {
			const answer = await notModifiedIfMatches(
				request("GET", header),
				response({ etag, headers: { "cache-control": "public, max-age=60" } }),
			);
			expect(answer.status).toBe(304);
			expect(answer.headers.get("etag")).toBe(etag);
			expect(answer.headers.get("cache-control")).toBe("public, max-age=60");
			expect(await answer.text()).toBe("");
		}
	});

	it("returns the page when the tag differs, is missing, or the request is not a GET", async () => {
		const page = response({ etag });
		expect(await notModifiedIfMatches(request("GET", '"other"'), page)).toBe(
			page,
		);
		const plain = response();
		expect(await notModifiedIfMatches(request("GET", etag), plain)).toBe(plain);
		const unconditional = response({ etag });
		expect(await notModifiedIfMatches(request("GET"), unconditional)).toBe(
			unconditional,
		);
		const posted = response({ etag });
		expect(await notModifiedIfMatches(request("POST", etag), posted)).toBe(
			posted,
		);
		const missing = response({ etag, status: 404 });
		expect(await notModifiedIfMatches(request("GET", etag), missing)).toBe(
			missing,
		);
	});

	it("applies the same rule in the hook, to whatever the rest of the app answers", async () => {
		const answer = await handleConditional({
			event: { request: request("GET", '"abc"') } as never,
			resolve: async () => response({ etag: '"abc"' }),
		} as never);
		expect(answer.status).toBe(304);
	});
});
