/** The PDF pool of this instance. Import from here; `stopPdf` is a drain step. */
import { config } from "../startup.ts";
import { launchChromium } from "./chromium.ts";
import { fontCssFor } from "./fonts.ts";
import { createPdfPool, type PdfPool } from "./pool.ts";

export * from "./export.ts";
export { PdfTimeoutError, PdfUnavailableError, type PdfPool } from "./pool.ts";

let current: PdfPool | undefined;

/** The instance's pool; Chromium starts with the first export. */
export function pdfPool(): PdfPool {
	current ??= createPdfPool({
		launch: () => launchChromium(config().pdf),
		size: config().pdf.poolSize,
		timeoutMs: config().pdf.timeoutSeconds * 1000,
		fontCss: fontCssFor(config().pdf.fontPath),
	});
	return current;
}

/** Closes the browser when the instance drains. */
export async function stopPdf(): Promise<void> {
	const pool = current;
	current = undefined;
	await pool?.close();
}
