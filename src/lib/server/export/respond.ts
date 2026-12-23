/** The HTTP answers of the ZIP routes (ADR 0073). */
import { Readable } from "node:stream";
import { dispositionName } from "../attachments/headers.ts";

/** The headers of a ZIP download. Never cached: what is inside depends on who asks, and on when. */
export function zipHeaders(
	filename: string,
	size?: number,
): Record<string, string> {
	return {
		"content-type": "application/zip",
		...(size !== undefined && { "content-length": String(size) }),
		"content-disposition": `attachment; ${dispositionName(filename)}`,
		"x-content-type-options": "nosniff",
		"cache-control": "private, no-store",
	};
}

/** A Node stream as a response body. */
export function webBody(stream: Readable): ReadableStream<Uint8Array> {
	return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
}
