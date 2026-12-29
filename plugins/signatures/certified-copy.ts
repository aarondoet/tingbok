/*
 * The signed copy of a protocol whose signatures have certificates (PAdES). Its extra page is written first, with an
 * empty field for each role. Every signature then fills the field of its role with the name and the time, and signs the
 * whole file as it is by then. Filling a field and signing are the only changes a signature allows later on.
 */
import {
	type PDFPage,
	PDF,
	PdfDict,
	PdfNumber,
	PdfRef,
	type TextField,
	type RevocationProvider,
	type TimestampAuthority,
} from "@libpdf/core";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";
import {
	append,
	appendPage,
	embedRegular,
	INK,
	localeOf,
	MARGIN,
	printable,
	WIDTH,
} from "./page.ts";
import { libraryTime } from "./times.ts";
import type { Version } from "./types.ts";

const FIELD_HEIGHT = 20;
const FIELD_WIDTH = WIDTH - 2 * MARGIN;
const FIELD_SIZE = 11;
/** The space a field keeps free on both sides together, at least. */
const FIELD_PADDING = 8;
/** The flag of a field that readers of the PDF cannot fill (ISO 32000, 12.7.3.1). */
const READ_ONLY = 1;
/** Room for a signature with its certificates and the timestamp, in bytes. */
const SIGNATURE_SIZE = 24_576;

const textName = (roleId: string) => `role-${roleId}`;
const signatureName = (roleId: string) => `signature-${roleId}`;

/**
 * Makes one object of a field and its place on the page. The library writes two, and checkers of signatures accept later
 * changes to a field of this form only.
 */
function merge(pdf: PDF, page: PDFPage, field: TextField): void {
	const resolve = (ref: PdfRef) => pdf.getObject(ref);
	const dict = field.getDict();
	const fields = pdf
		.getCatalog()
		.getDict("AcroForm", resolve)!
		.getArray("Fields", resolve)!;
	const own = [...fields].find(
		(item) => item instanceof PdfRef && pdf.getObject(item) === dict,
	)!;
	const placed = dict.getArray("Kids", resolve)!.at(0) as PdfRef;
	for (const [key, value] of pdf.getObject(placed) as PdfDict) {
		if (key.value !== "Parent") dict.set(key.value, value);
	}
	dict.delete("Kids");
	const annotations = page.dict.getArray("Annots", resolve)!;
	annotations.set([...annotations].indexOf(placed), own);
}

export interface CertifiedCopy {
	/** The published file, untouched. */
	published: Uint8Array;
	/** The checksums of the published files. A copy for the public names the one of the public file only. */
	hashes: readonly { version: Version; hash: string }[];
	typeName: string;
	/** `YYYY-MM-DD`. */
	date: string;
	roles: readonly { id: string; name: string }[];
	/** Where the root certificate is, to check the signatures with. */
	rootUrl: string;
}

/** The published file with the page for the signatures, before the first one. */
export async function startCopy({
	published,
	hashes,
	typeName,
	date,
	roles,
	rootUrl,
}: CertifiedCopy): Promise<Uint8Array> {
	const pdf = await PDF.load(published);
	const { locale, write, reserve, bold, regular } = appendPage(pdf);
	write(m.copy_heading({}, { locale }), { font: bold, size: 18 });
	write(
		m.protocol_name(
			{ type: typeName, date: Temporal.PlainDate.from(date) },
			{ locale },
		),
		{ size: 12, gap: 6 },
	);
	write(m.certified_intro({}, { locale }), { gap: 14 });
	const form = pdf.getOrCreateForm();
	for (const { id, name } of roles) {
		write(name, { font: bold, size: 12, gap: 16 });
		const { page, y } = reserve(FIELD_HEIGHT);
		const field = form.createTextField(textName(id), {
			font: regular,
			fontSize: FIELD_SIZE,
			color: INK,
			borderWidth: 0,
		});
		field.getDict().set("Ff", PdfNumber.of(READ_ONLY));
		await page.drawField(field, {
			x: MARGIN,
			y,
			width: FIELD_WIDTH,
			height: FIELD_HEIGHT,
		});
		merge(pdf, page, field);
	}
	write(m.certified_check({ url: rootUrl }, { locale }), { gap: 20 });
	for (const { version, hash } of hashes) {
		const label = version === "public" ? m.copy_public : m.copy_internal;
		write(label({}, { locale }), { size: 8, gap: 6 });
		write(hash, { size: 8 });
	}
	write(m.copy_check({ bytes: String(published.length) }, { locale }), {
		gap: 8,
	});
	write(m.certified_level({}, { locale }), { gap: 8 });
	return append(pdf, published);
}

export interface Signer {
	role: { id: string; name: string };
	name: string;
	/** When it is signed, and in which time zone the page says so. */
	at: Temporal.Instant;
	timeZone: string;
	/** The certificate of the signature, and those above it, in DER. */
	certificate: Uint8Array;
	chain: Uint8Array[];
}

async function sign(
	before: Uint8Array,
	{ role, name, at, timeZone, certificate, chain }: Signer,
	signature: (data: Uint8Array) => Uint8Array,
	timestampAuthority?: TimestampAuthority,
): Promise<Uint8Array> {
	const filled = await PDF.load(before);
	const font = embedRegular(filled);
	const locale = localeOf(filled);
	const text = printable(
		font,
		m.certified_by(
			{
				name,
				at: at.toZonedDateTimeISO(timeZone).toPlainDateTime(),
				zone: timeZone,
			},
			{ locale },
		),
	);
	const width = font.getTextWidth(text, FIELD_SIZE);
	const field = filled.getForm()!.getTextField(textName(role.id))!;
	field.setFont(font);
	field.setFontSize(
		Math.min(FIELD_SIZE, (FIELD_SIZE * (FIELD_WIDTH - FIELD_PADDING)) / width),
	);
	// The library refuses to fill a field that readers cannot fill.
	field.getDict().set("Ff", PdfNumber.of(0));
	await field.setValue(text);
	field.getDict().set("Ff", PdfNumber.of(READ_ONLY));
	const pdf = await PDF.load(await append(filled, before));
	const { bytes } = await pdf.sign({
		signer: {
			certificate,
			certificateChain: chain,
			keyType: "EC",
			signatureAlgorithm: "ECDSA",
			sign: async (data) => signature(new Uint8Array(data)),
		},
		fieldName: signatureName(role.id),
		reason: role.name,
		signingTime: libraryTime(at),
		estimatedSize: SIGNATURE_SIZE,
		...(timestampAuthority === undefined
			? { level: "B-B" }
			: { level: "B-T", timestampAuthority }),
	});
	return bytes;
}

/**
 * What somebody has to sign to add their signature. The same input always gives the same bytes. The library wants the
 * signature at once, so it is stopped at that point.
 */
export const dataToSign = (
	before: Uint8Array,
	signer: Signer,
): Promise<Uint8Array> =>
	new Promise((resolve, reject) => {
		sign(before, signer, (data) => {
			resolve(data);
			throw new Error("Only the data to sign was wanted");
		}).then(reject, reject);
	});

/** Adds a signature (ECDSA, in DER) to a copy, with a timestamp. */
export const addSignature = (
	before: Uint8Array,
	signer: Signer,
	signature: Uint8Array,
	timestampAuthority: TimestampAuthority,
): Promise<Uint8Array> =>
	sign(before, signer, () => signature, timestampAuthority);

/** Finishes a copy: with everything that is needed to check it later, and a timestamp over all of it. */
export async function finishCopy(
	copy: Uint8Array,
	options: {
		timestampAuthority: TimestampAuthority;
		revocationProvider: RevocationProvider;
	},
): Promise<Uint8Array> {
	const pdf = await PDF.load(copy);
	const { bytes } = await pdf.addArchivalData({
		...options,
		estimatedSize: SIGNATURE_SIZE,
	});
	return bytes;
}
