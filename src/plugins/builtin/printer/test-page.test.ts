import { describe, expect, it } from "vitest";
import { testPagePdf } from "./test-page.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("the test page PDF", () => {
	it("is a one-page PDF whose cross-reference offsets point at its objects", () => {
		const pdf = text(testPagePdf(["Tingbok test page", "Printer: Office"]));
		expect(pdf.startsWith("%PDF-1.4\n")).toBe(true);
		expect(pdf.endsWith("%%EOF\n")).toBe(true);
		const xref = Number(/startxref\n(\d+)\n/.exec(pdf)?.[1]);
		expect(pdf.slice(xref, xref + 4)).toBe("xref");
		const offsets = [...pdf.matchAll(/(\d{10}) 00000 n \n/g)].map((match) =>
			Number(match[1]),
		);
		expect(offsets).toHaveLength(5);
		offsets.forEach((offset, index) => {
			const header = `${index + 1} 0 obj`;
			expect(pdf.slice(offset, offset + header.length)).toBe(header);
		});
	});

	it("writes the first line large and each further line below it", () => {
		const pdf = text(testPagePdf(["First", "Second"]));
		expect(pdf).toContain("(First) Tj");
		expect(pdf).toContain("0 -28 Td\n(Second) Tj");
	});

	it("escapes the PDF string delimiters and replaces characters outside printable ASCII", () => {
		const pdf = text(testPagePdf(["a (b) \\ c", "Grüße\tend"]));
		expect(pdf).toContain("(a \\(b\\) \\\\ c) Tj");
		expect(pdf).toContain("(Gr??e?end) Tj");
	});
});
