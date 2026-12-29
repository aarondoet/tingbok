/*
 * The signed copy: the published PDF with a page at the end that says who signed it. The page is appended, so the copy
 * starts with the bytes of the published file, and anybody can check that part against the checksum on the page.
 */
import { PDF } from "@libpdf/core";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";
import { append, appendPage } from "./page.ts";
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

export async function signedCopy({
	published,
	hashes,
	typeName,
	date,
	timeZone,
	signatures,
}: SignedCopy): Promise<Uint8Array> {
	const pdf = await PDF.load(published);
	const { locale, write, bold } = appendPage(pdf);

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

	return append(pdf, published);
}
