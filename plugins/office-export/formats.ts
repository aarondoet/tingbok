/* The formats and their addresses, which the server and the pages share. */

/** The extension of a file, which is also the name of its format in pandoc. */
export type Format = "docx" | "odt";

export const MEDIA_TYPES: Readonly<Record<Format, string>> = {
	docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	odt: "application/vnd.oasis.opendocument.text",
};

export const FORMATS = Object.keys(MEDIA_TYPES) as Format[];

/** The address of a protocol's file; the public version unless `internal`. */
export const downloadPath = (
	slug: string,
	format: Format,
	internal = false,
): string =>
	`/api/v1/plugins/tingbok/office-export/protocols/${encodeURIComponent(slug)}/export.${format}${internal ? "?version=internal" : ""}`;
