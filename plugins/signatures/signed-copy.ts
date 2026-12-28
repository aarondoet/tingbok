/*
 * The signed copy: the published PDF with a page at the end that says who signed it. The page is appended, so the copy
 * starts with the bytes of the published file, and anybody can check that part against the checksum on the page.
 */
import boldFont from "@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf?inline";
import regularFont from "@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf?inline";
import { type EmbeddedFont, PDF, rgb } from "@libpdf/core";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";
import type { Version } from "./types.ts";

export interface SignedCopy {
	/** The published file, untouched. */
	published: Uint8Array;
	/** The checksums that were signed. A copy for the public names the one of the public file only. */
	hashes: readonly { version: Version; hash: string }[];
	typeName: string;
	/** `YYYY-MM-DD`. */
	date: string;
	timeZone: string;
	signatures: readonly {
		role: string;
		/** Null when the person was forgotten. */
		name: string | null;
		/** The wall-clock time in the time zone. */
		at: string;
	}[];
}

/** The language of the page when the published file does not say which one it is in. */
const FALLBACK_LOCALE = "en";
const MARGIN = 50;
const WIDTH = 595;
const HEIGHT = 842;
const INK = rgb(0.1, 0.1, 0.1);
/** Stands for a character the font does not have. */
const UNKNOWN = "\u{fffd}";

const bytesOf = (dataUrl: string): Uint8Array =>
	new Uint8Array(
		Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"),
	);

/** The text with only characters the font has. */
function printable(font: EmbeddedFont, text: string): string {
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

export async function signedCopy({
	published,
	hashes,
	typeName,
	date,
	timeZone,
	signatures,
}: SignedCopy): Promise<Uint8Array> {
	const pdf = await PDF.load(published);
	const locale = pdf.getLanguage() ?? FALLBACK_LOCALE;
	const regular = pdf.embedFont(bytesOf(regularFont));
	const bold = pdf.embedFont(bytesOf(boldFont));

	let page = pdf.addPage({ size: "a4" });
	let y = HEIGHT - MARGIN;
	const write = (
		text: string,
		{ font = regular, size = 10, gap = 0, indent = 0 } = {},
	) => {
		const lines = wrapped(
			printable(font, text),
			WIDTH - 2 * MARGIN - indent,
			(part) => font.getTextWidth(part, size),
		);
		y -= gap;
		for (const line of lines) {
			if (y - size * 1.4 < MARGIN) {
				page = pdf.addPage({ size: "a4" });
				y = HEIGHT - MARGIN;
			}
			y -= size * 1.4;
			page.drawText(line, { x: MARGIN + indent, y, size, font, color: INK });
		}
	};

	write(m.copy_heading({}, { locale }), { font: bold, size: 18 });
	write(
		m.protocol_name(
			{ type: typeName, date: Temporal.PlainDate.from(date) },
			{ locale },
		),
		{ size: 12, gap: 6 },
	);
	write(m.copy_intro({}, { locale }), { gap: 14 });
	for (const { role, name, at } of signatures) {
		write(role, { font: bold, size: 12, gap: 16 });
		write(name ?? m.name_removed({}, { locale }), { size: 12 });
		write(
			m.copy_time(
				{ at: Temporal.PlainDateTime.from(at), zone: timeZone },
				{ locale },
			),
		);
		for (const { version, hash } of hashes) {
			const label = version === "public" ? m.copy_public : m.copy_internal;
			write(label({}, { locale }), { size: 8, gap: 2 });
			write(hash, { size: 8 });
		}
	}
	write(m.copy_check({ bytes: String(published.length) }, { locale }), {
		gap: 20,
	});
	write(m.copy_level({}, { locale }), { gap: 8 });

	const copy = await pdf.save({ incremental: true, subsetFonts: true });
	if (
		!Buffer.from(copy.buffer, copy.byteOffset)
			.subarray(0, published.length)
			.equals(published)
	) {
		throw new Error(
			"The published PDF changed while the signatures were added",
		);
	}
	return copy;
}
