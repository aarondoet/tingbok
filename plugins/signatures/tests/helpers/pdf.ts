import { PDF } from "@libpdf/core";

/** A PDF of one page with a text, as if it had been published. */
export async function pdfOf(
	text: string,
	language = "en",
): Promise<Uint8Array> {
	const pdf = PDF.create();
	pdf.setLanguage(language);
	pdf.addPage({ size: "a4" }).drawText(text, { x: 50, y: 700 });
	return pdf.save();
}
