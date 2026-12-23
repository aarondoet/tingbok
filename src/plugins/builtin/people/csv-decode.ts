/*
 * The text of a CSV file, whatever a spreadsheet saved it as, and the limits of a file. It runs in the browser, before the text is
 * sent, and is apart from `csv.ts` so that the page does not load the parser.
 */

/**
 * The largest CSV file the import takes. The text goes to the server in one request, whose size
 * `BODY_SIZE_LIMIT` limits to 512 KiB by default; the transport adds about a third.
 */
export const MAX_CSV_BYTES = 256 * 1024;

/** The most rows of one import, so that it stays one short transaction. */
export const MAX_CSV_ROWS = 2000;

/**
 * Decodes a CSV file: UTF-16 with a byte order mark (Excel's "Unicode text"), UTF-8 with or without one,
 * and Windows-1252 for anything that is not valid UTF-8 (what Excel writes as "CSV" in Western Europe).
 */
export function decodeCsv(bytes: Uint8Array): string {
	if (bytes[0] === 0xff && bytes[1] === 0xfe) {
		return new TextDecoder("utf-16le").decode(bytes);
	}
	if (bytes[0] === 0xfe && bytes[1] === 0xff) {
		return new TextDecoder("utf-16be").decode(bytes);
	}
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder("windows-1252").decode(bytes);
	}
}
