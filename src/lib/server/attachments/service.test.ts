import { describe, expect, it } from "vitest";
import { dispositionName } from "./headers.ts";
import { freeName, matchesSignature } from "./service.ts";

describe("names and signatures", () => {
	it("finds a free name next to the taken ones", () => {
		expect(freeName("a.png", new Set())).toBe("a.png");
		expect(freeName("A.png", new Set(["a.png"]))).toBe("A-2.png");
		expect(freeName("a", new Set(["a", "a-2"]))).toBe("a-3");
		expect(freeName(".hidden", new Set([".hidden"]))).toBe(".hidden-2");
	});
	it("checks the first bytes of images only", () => {
		const bytes = (text: string) =>
			Uint8Array.from(Buffer.from(text, "latin1"));
		expect(matchesSignature("application/pdf", bytes("anything"))).toBe(true);
		expect(matchesSignature("image/jpeg", bytes("\xff\xd8\xff\xe0"))).toBe(
			true,
		);
		expect(matchesSignature("image/jpeg", bytes("GIF89a"))).toBe(false);
		expect(matchesSignature("image/gif", bytes("GIF89a"))).toBe(true);
		expect(matchesSignature("image/gif", bytes("GIF87a"))).toBe(true);
		expect(matchesSignature("image/gif", bytes("GIF80a"))).toBe(false);
		expect(matchesSignature("image/webp", bytes("RIFF1234WEBP"))).toBe(true);
		expect(matchesSignature("image/webp", bytes("RIFF1234WAVE"))).toBe(false);
		expect(matchesSignature("image/png", bytes("\x89PNG\r\n\x1a\n"))).toBe(
			true,
		);
		expect(matchesSignature("image/png", bytes("\x89PNG"))).toBe(false);
	});
	it("writes a download name with an ASCII fallback", () => {
		expect(dispositionName("a b.txt")).toBe(
			`filename="a b.txt"; filename*=UTF-8''a%20b.txt`,
		);
		expect(dispositionName('ü"%.txt')).toBe(
			`filename="_\\"_.txt"`.replace('\\"', "_") +
				`; filename*=UTF-8''%C3%BC%22%25.txt`,
		);
	});
});
