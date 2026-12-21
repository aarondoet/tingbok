import { describe, expect, it } from "vitest";
import { pageNonce } from "./csp.ts";

/** A document with the given script element (or none), as far as `pageNonce` reads it. */
function documentWith(script: { nonce: string } | null): Document {
	return {
		querySelector: (selector: string) => {
			expect(selector).toBe("script[nonce]");
			return script;
		},
	} as unknown as Document;
}

describe("pageNonce", () => {
	it("reads the nonce of the page's scripts from the element's property", () => {
		expect(pageNonce(documentWith({ nonce: "abc123" }))).toBe("abc123");
	});

	it("is empty when the page has no script with a nonce", () => {
		expect(pageNonce(documentWith(null))).toBe("");
	});
});
