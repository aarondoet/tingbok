/*
 * The patterns that sort the protocols in an archive: folders, file names, titles and tags with placeholders. A value
 * never adds a folder of its own: only the slashes of the pattern do.
 */
import { type Placeholder, PLACEHOLDERS } from "./types.ts";

/** What a protocol puts in the place of each placeholder. */
export type Values = Record<Placeholder, string>;

const NAMES = /\{([^{}]*)\}/g;
/** What file systems and WebDAV servers do not take in a name: `\ / : * ? " < > |` and control characters. */
// eslint-disable-next-line no-control-regex -- control characters are what is looked for
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f\u007f]+/g;
/** Many file systems take 255 bytes for a name; a version, the ending and a longer encoding need some of them. */
const NAME_BYTES = 200;

/** Whether every placeholder of a pattern is known. */
export const isPattern = (pattern: string): boolean =>
	!/[{}]/.test(
		pattern.replaceAll(NAMES, (whole, name) =>
			(PLACEHOLDERS as readonly string[]).includes(name) ? "" : whole,
		),
	);

/** The values of a protocol. Its date is a wall-clock date, `YYYY-MM-DD`. */
export const valuesOf = ({
	type,
	date,
	slug,
}: {
	type: string;
	date: string;
	slug: string;
}): Values => ({
	type,
	year: date.slice(0, 4),
	month: date.slice(5, 7),
	date,
	protocol: slug,
});

/** A pattern with its placeholders filled in, for a title or a tag. */
export const fill = (pattern: string, values: Values): string =>
	pattern
		.replaceAll(NAMES, (_whole, name) => values[name as Placeholder])
		.trim();

/** Cuts a text to a number of bytes in UTF-8, never within a character. */
function cut(text: string, bytes: number): string {
	let size = 0;
	let end = "";
	for (const character of text) {
		size += Buffer.byteLength(character);
		if (size > bytes) break;
		end += character;
	}
	return end;
}

/** A text as the name of a file or folder. */
export const nameOf = (text: string): string =>
	cut(text.replaceAll(FORBIDDEN, "-"), NAME_BYTES)
		// Windows drops dots and spaces at the end, and `.` and `..` are no names.
		.replace(/^[\s.]+|[\s.]+$/g, "");

/** The path of a file without its version and ending: the folders of the pattern, then the name. */
export function pathOf(
	{ folder, file }: { folder: string; file: string },
	values: Values,
): string {
	const parts = folder
		.split("/")
		.map((part) => nameOf(fill(part, values)))
		.filter((part) => part !== "");
	return [...parts, nameOf(fill(file, values)) || values.protocol].join("/");
}
