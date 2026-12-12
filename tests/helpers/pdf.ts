/** Reads a PDF in tests: the number of pages and the extractable text (never the bytes). */
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export async function readPdf(
	bytes: Uint8Array,
): Promise<{ pages: number; text: string }> {
	const task = getDocument({ data: new Uint8Array(bytes) });
	const doc = await task.promise;
	const parts: string[] = [];
	for (let n = 1; n <= doc.numPages; n++) {
		const page = await doc.getPage(n);
		const content = await page.getTextContent();
		parts.push(
			content.items.map((item) => ("str" in item ? item.str : "")).join(" "),
		);
	}
	const pages = doc.numPages;
	await task.destroy();
	return { pages, text: parts.join("\n") };
}
