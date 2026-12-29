/*
 * A page at the end of a published PDF. It is appended to the file, whose bytes stay as they are, so anybody can cut the
 * published file out of a copy and check it.
 */
import boldFont from "@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf?inline";
import regularFont from "@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf?inline";
import { type EmbeddedFont, type PDF, type PDFPage, rgb } from "@libpdf/core";

/** The language of the page when the published file does not say which one it is in. */
const FALLBACK_LOCALE = "en";
export const MARGIN = 50;
export const WIDTH = 595;
const HEIGHT = 842;
export const INK = rgb(0.1, 0.1, 0.1);
/** Stands for a character the font does not have. */
const UNKNOWN = "\u{fffd}";

const bytesOf = (dataUrl: string): Uint8Array =>
	new Uint8Array(
		Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"),
	);

/** The text with only characters the font has. */
export function printable(font: EmbeddedFont, text: string): string {
	if (font.canEncode(text)) return text;
	return [...text]
		.map((char) => (font.canEncode(char) ? char : UNKNOWN))
		.join("");
}

/** The lines of a text that fit a width. A word that is too long for a line of its own is cut. */
export function wrapped(
	text: string,
	width: number,
	widthOf: (text: string) => number,
): string[] {
	const lines: string[] = [];
	let line = "";
	for (const word of text.split(/\s+/)) {
		const longer = line === "" ? word : `${line} ${word}`;
		if (widthOf(longer) <= width) {
			line = longer;
			continue;
		}
		if (line !== "") lines.push(line);
		line = "";
		for (const char of word) {
			if (widthOf(line + char) > width) {
				lines.push(line);
				line = "";
			}
			line += char;
		}
	}
	lines.push(line);
	return lines;
}

/** The font for what is written on the page later. */
/** The language of a PDF, for what is added to it. */
export const localeOf = (pdf: PDF): string =>
	pdf.getLanguage() ?? FALLBACK_LOCALE;

export const embedRegular = (pdf: PDF): EmbeddedFont =>
	pdf.embedFont(bytesOf(regularFont));

export interface Place {
	page: PDFPage;
	/** The top of the free space. */
	y: number;
}

/** Appends a page, and answers how to write on it from top to bottom. More pages follow when it is full. */
export function appendPage(pdf: PDF) {
	const regular = embedRegular(pdf);
	const bold = pdf.embedFont(bytesOf(boldFont));
	const place: Place = {
		page: pdf.addPage({ size: "a4" }),
		y: HEIGHT - MARGIN,
	};
	/** Keeps a height free, on the next page when this one has too little left. */
	const reserve = (height: number): Place => {
		if (place.y - height < MARGIN) {
			place.page = pdf.addPage({ size: "a4" });
			place.y = HEIGHT - MARGIN;
		}
		place.y -= height;
		return place;
	};
	const write = (
		text: string,
		{ font = regular, size = 10, gap = 0 } = {},
	): void => {
		const lines = wrapped(printable(font, text), WIDTH - 2 * MARGIN, (part) =>
			font.getTextWidth(part, size),
		);
		place.y -= gap;
		for (const line of lines) {
			const { page, y } = reserve(size * 1.4);
			page.drawText(line, { x: MARGIN, y, size, font, color: INK });
		}
	};
	return {
		bold,
		locale: localeOf(pdf),
		regular,
		reserve,
		write,
	};
}

/** Saves what was added to a file behind its bytes. */
export async function append(
	pdf: PDF,
	before: Uint8Array,
): Promise<Uint8Array> {
	const after = await pdf.save({ incremental: true, subsetFonts: true });
	if (
		!Buffer.from(after.buffer, after.byteOffset)
			.subarray(0, before.length)
			.equals(before)
	) {
		throw new Error("The PDF changed while something was added to it");
	}
	return after;
}
