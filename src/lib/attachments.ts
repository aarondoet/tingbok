/*
 * What the client and the server both know about attachments: the form of a name, the values of the
 * admin setting and where an attachment is served. Pure and isomorphic.
 */
import * as v from "valibot";
import { readSource } from "#lib/syntax/images.ts";

/** The longest attachment name, in characters. */
export const MAX_ATTACHMENT_NAME = 200;

/**
 * Whether a text can name an attachment: not empty, not longer than the limit, no control
 * characters, and a name an image reference can reach (no `:`, `/`, `\` and `..`, which the
 * document format reads as an external source).
 */
export function isAttachmentName(name: string): boolean {
	return (
		name !== "" &&
		name.length <= MAX_ATTACHMENT_NAME &&
		name === name.trim() &&
		// eslint-disable-next-line no-control-regex
		!/[\u0000-\u001f\u007f]/.test(name) &&
		readSource(name).kind === "attachment" &&
		!name.includes("%")
	);
}

/** The media type of an upload: lower case, with no parameters. */
const MimeType = v.pipe(
	v.string(),
	v.trim(),
	v.toLowerCase(),
	v.regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/),
);

/** The admin setting: how large a file may be and which media types are accepted. */
export const AttachmentLimits = v.object({
	maxBytes: v.pipe(v.number(), v.integer(), v.minValue(1)),
	mimeTypes: v.pipe(v.array(MimeType), v.minLength(1), v.maxLength(200)),
});
export type AttachmentLimits = v.InferOutput<typeof AttachmentLimits>;

/** Where an attachment of a protocol is served (the name is URL-encoded). */
export function attachmentPath(slug: string, name: string): string {
	return `${attachmentsUrl(slug)}/${encodeURIComponent(name)}`;
}

/** A file name from the browser, cleaned to a usable attachment name (the directory part is dropped). */
export function nameFromFile(fileName: string): string {
	const base = fileName.split(/[\\/]/).pop()!;
	return (
		base
			.replace(/[:%]/g, "-")
			// eslint-disable-next-line no-control-regex
			.replace(/[\u0000-\u001f\u007f]/g, "")
			.replace(/\.{2,}/g, ".")
			.trim()
			.slice(0, MAX_ATTACHMENT_NAME)
	);
}

/** Where an image source is loaded from: the attachment it names (under `base`), or nothing for an external source. */
export function imageSource(src: string, base: string): string | undefined {
	const reading = readSource(src);
	if (reading.kind === "external") return undefined;
	const relative = src.startsWith("./") ? src.slice(2) : src;
	let name = relative;
	try {
		name = decodeURIComponent(relative);
	} catch {
		// Invalid encoding is matched as written, as in the lint.
	}
	return `${base}/${encodeURIComponent(name)}`;
}

/** The key of the Svelte context that holds the base path of a protocol's attachments. */
export const ATTACHMENT_BASE = Symbol("attachment-base");

/** The route that takes uploads for a protocol. */
export function attachmentsUrl(slug: string): string {
	return `/protocols/${encodeURIComponent(slug)}/attachments`;
}
