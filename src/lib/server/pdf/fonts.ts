/*
 * The font of PDF exports: the bundled Liberation Sans, or the one font an admin names with
 * `PDF_FONT_FILE` (a TrueType, OpenType, WOFF or WOFF2 file, for example one that has the characters of
 * a script the bundled font lacks). The font is embedded as data in the export's page, because an export
 * loads nothing from the network. Every export names the family `PDF_FONT_FAMILY` first in its CSS.
 */
import { readFileSync, statSync } from "node:fs";
import boldItalic from "../../../../templates/default/fonts/LiberationSans-BoldItalic.woff2?inline";
import bold from "../../../../templates/default/fonts/LiberationSans-Bold.woff2?inline";
import italic from "../../../../templates/default/fonts/LiberationSans-Italic.woff2?inline";
import regular from "../../../../templates/default/fonts/LiberationSans-Regular.woff2?inline";

/** The family name the export's CSS uses. */
export const PDF_FONT_FAMILY = "Tingbok PDF";

/** The largest font file an admin may name: it is embedded in every export page. */
export const MAX_FONT_BYTES = 32 * 1024 * 1024;

export type FontFormat = "woff2" | "woff" | "truetype" | "opentype";

/** The font was not usable: the file cannot be read, is not a font or is too large. */
export class PdfFontError extends Error {
	override name = "PdfFontError";
}

interface Face {
	readonly url: string;
	readonly format: FontFormat;
	readonly weight: "normal" | "bold";
	readonly style: "normal" | "italic";
}

const MIME: Record<FontFormat, string> = {
	woff2: "font/woff2",
	woff: "font/woff",
	truetype: "font/ttf",
	opentype: "font/otf",
};

/** The format of a font file from its first four bytes, or undefined when it is none of the four. */
export function fontFormatOf(bytes: Uint8Array): FontFormat | undefined {
	switch (String.fromCharCode(...bytes.subarray(0, 4))) {
		case "wOF2":
			return "woff2";
		case "wOFF":
			return "woff";
		case "OTTO":
			return "opentype";
		case "true":
		case "\u0000\u0001\u0000\u0000":
			return "truetype";
		default:
			return undefined;
	}
}

/** The CSS of the faces: one `@font-face` rule each, all in the export's family. */
function cssOf(faces: readonly Face[]): string {
	return faces
		.map(
			(face) =>
				`@font-face{font-family:"${PDF_FONT_FAMILY}";src:url("${face.url}") format("${face.format}");font-weight:${face.weight};font-style:${face.style};}`,
		)
		.join("\n");
}

const BUNDLED_CSS = cssOf([
	{ url: regular, format: "woff2", weight: "normal", style: "normal" },
	{ url: bold, format: "woff2", weight: "bold", style: "normal" },
	{ url: italic, format: "woff2", weight: "normal", style: "italic" },
	{ url: boldItalic, format: "woff2", weight: "bold", style: "italic" },
]);

/** The CSS of a named file: one face, which the browser slants and thickens when a style needs it. */
function customCss(path: string): string {
	let size: number;
	try {
		size = statSync(path).size;
	} catch (error) {
		throw new PdfFontError(`The PDF font file cannot be read: ${path}`, {
			cause: error,
		});
	}
	if (size > MAX_FONT_BYTES) {
		throw new PdfFontError("The PDF font file is larger than 32 MiB");
	}
	const bytes = readFileSync(path);
	const format = fontFormatOf(bytes);
	if (format === undefined) {
		throw new PdfFontError(
			"The PDF font file is not a TrueType, OpenType, WOFF or WOFF2 file",
		);
	}
	const url = `data:${MIME[format]};base64,${bytes.toString("base64")}`;
	return cssOf([{ url, format, weight: "normal", style: "normal" }]);
}

const cache = new Map<string, string>();

/**
 * The CSS that defines the export font: the bundled faces without a file, or the named file. A file is
 * read once per process; its content does not change under a running instance, and a restart reads a
 * changed file.
 */
export function fontCssFor(path: string | undefined): string {
	if (path === undefined) return BUNDLED_CSS;
	const cached = cache.get(path);
	if (cached !== undefined) return cached;
	const css = customCss(path);
	cache.set(path, css);
	return css;
}
