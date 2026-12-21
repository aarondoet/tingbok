import { describe, expect, it } from "vitest";
import {
	handleSecurityHeaders,
	NON_HTML_CONTENT_SECURITY_POLICY,
	SECURITY_HEADERS,
	withStyleNonce,
} from "./security-headers.ts";

/** Runs the hook around a resolver that answers with `response`. */
async function through(response: Response): Promise<Response> {
	return handleSecurityHeaders({
		event: {} as never,
		resolve: async () => response,
	} as never) as Promise<Response>;
}

describe("handleSecurityHeaders", () => {
	it("sets every secure header on a response that has none", async () => {
		const out = await through(
			new Response("{}", {
				headers: { "content-type": "application/json" },
			}),
		);
		for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
			expect(out.headers.get(name), name).toBe(value);
		}
	});

	it("forbids loading and framing on a non-HTML response", async () => {
		const out = await through(
			new Response("body", {
				headers: { "content-type": "image/png" },
			}),
		);
		expect(out.headers.get("content-security-policy")).toBe(
			NON_HTML_CONTENT_SECURITY_POLICY,
		);
		expect(NON_HTML_CONTENT_SECURITY_POLICY).toContain("default-src 'none'");
		expect(NON_HTML_CONTENT_SECURITY_POLICY).toContain(
			"frame-ancestors 'none'",
		);
	});

	it("leaves the policy of an HTML page to SvelteKit", async () => {
		const out = await through(
			new Response("<!doctype html>", {
				headers: { "content-type": "text/html; charset=utf-8" },
			}),
		);
		expect(out.headers.get("content-security-policy")).toBeNull();
		expect(out.headers.get("x-frame-options")).toBe("DENY");
	});

	it("keeps a header that the response sets itself", async () => {
		const out = await through(
			new Response("x", {
				headers: {
					"content-type": "text/plain",
					"x-content-type-options": "custom",
					"content-security-policy": "sandbox",
				},
			}),
		);
		expect(out.headers.get("x-content-type-options")).toBe("custom");
		expect(out.headers.get("content-security-policy")).toBe("sandbox");
	});

	it("keeps the policy an HTML page already carries", async () => {
		const out = await through(
			new Response("<!doctype html>", {
				headers: {
					"content-type": "text/html",
					"content-security-policy": "script-src 'nonce-abc'",
				},
			}),
		);
		expect(out.headers.get("content-security-policy")).toBe(
			"script-src 'nonce-abc'",
		);
	});

	it("gives a page's styles the page's script nonce, so styles the page creates run", async () => {
		const out = await through(
			new Response("<!doctype html>", {
				headers: {
					"content-type": "text/html",
					"content-security-policy":
						"default-src 'self'; script-src 'self' 'nonce-abc'; style-src 'self'; style-src-attr 'unsafe-inline'",
				},
			}),
		);
		expect(out.headers.get("content-security-policy")).toBe(
			"default-src 'self'; script-src 'self' 'nonce-abc'; style-src 'self' 'nonce-abc'; style-src-attr 'unsafe-inline'",
		);
	});
});

describe("withStyleNonce", () => {
	it("leaves a policy without a script nonce alone", () => {
		expect(withStyleNonce("style-src 'self'")).toBe("style-src 'self'");
	});

	it("does not repeat a nonce that style-src already has", () => {
		expect(
			withStyleNonce("script-src 'nonce-a'; style-src 'self' 'nonce-a'"),
		).toBe("script-src 'nonce-a'; style-src 'self' 'nonce-a'");
	});

	it("adds the nonce only to style-src, never to style-src-attr", () => {
		expect(
			withStyleNonce(
				"script-src 'nonce-a'; style-src-attr 'unsafe-inline'; style-src 'self'",
			),
		).toBe(
			"script-src 'nonce-a'; style-src-attr 'unsafe-inline'; style-src 'self' 'nonce-a'",
		);
	});

	it("leaves a policy that allows inline styles alone (the development server)", () => {
		expect(
			withStyleNonce("script-src 'nonce-a'; style-src 'self' 'unsafe-inline'"),
		).toBe("script-src 'nonce-a'; style-src 'self' 'unsafe-inline'");
	});
});
