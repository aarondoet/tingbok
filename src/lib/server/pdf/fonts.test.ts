import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
	MAX_FONT_BYTES,
	PDF_FONT_FAMILY,
	PdfFontError,
	fontCssFor,
	fontFormatOf,
} from "./fonts.ts";

const dir = mkdtempSync(join(tmpdir(), "tingbok-font-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A file that starts with the given bytes, padded to `size` bytes. */
function fontFile(name: string, head: string, size = 64): string {
	const path = join(dir, name);
	const bytes = new Uint8Array(size);
	bytes.set(Buffer.from(head, "latin1"));
	writeFileSync(path, bytes);
	return path;
}

describe("fontFormatOf", () => {
	it("recognises the four font containers by their first four bytes", () => {
		expect(fontFormatOf(Buffer.from("wOF2xxxx", "latin1"))).toBe("woff2");
		expect(fontFormatOf(Buffer.from("wOFFxxxx", "latin1"))).toBe("woff");
		expect(fontFormatOf(Buffer.from("OTTOxxxx", "latin1"))).toBe("opentype");
		expect(fontFormatOf(Buffer.from("true", "latin1"))).toBe("truetype");
		expect(fontFormatOf(Buffer.from([0, 1, 0, 0, 9]))).toBe("truetype");
	});

	it("does not know any other bytes", () => {
		expect(fontFormatOf(Buffer.from("%PDF-1.4", "latin1"))).toBeUndefined();
	});
});

describe("fontCssFor", () => {
	it("embeds the bundled Liberation Sans in four faces when no file is named", () => {
		const css = fontCssFor(undefined);
		expect(css.match(/@font-face/g)).toHaveLength(4);
		expect(css).toContain(`font-family:"${PDF_FONT_FAMILY}"`);
		expect(css).toContain("data:font/woff2;base64,");
		expect(css).toContain("font-weight:bold");
		expect(css).toContain("font-style:italic");
		// Embedded as data, because the export page loads nothing from the network.
		expect(css).not.toMatch(/url\("?https?:/);
	});

	it("embeds the named file as the one face of the family", () => {
		const path = fontFile("cjk.ttf", "\u0000\u0001\u0000\u0000");
		const css = fontCssFor(path);
		expect(css.match(/@font-face/g)).toHaveLength(1);
		expect(css).toContain('format("truetype")');
		expect(css).toContain("font-weight:normal");
		expect(css).toContain("data:font/ttf;base64,");
	});

	it("reads each file once per process", () => {
		const path = fontFile("once.woff", "wOFF");
		expect(fontCssFor(path)).toBe(fontCssFor(path));
	});

	it("refuses a file that cannot be read", () => {
		expect(() => fontCssFor(join(dir, "missing.ttf"))).toThrow(PdfFontError);
	});

	it("refuses a file that is not a font", () => {
		const path = fontFile("notes.txt", "Hello");
		expect(() => fontCssFor(path)).toThrow(
			/not a TrueType, OpenType, WOFF or WOFF2/,
		);
	});

	it("refuses a file larger than the limit before reading it", () => {
		const path = fontFile("huge.otf", "OTTO", MAX_FONT_BYTES + 1);
		expect(() => fontCssFor(path)).toThrow(/larger than/);
	});
});
