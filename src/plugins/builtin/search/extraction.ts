/*
 * The text of attachments, which extractors of other plugins read (`registerExtractor`). Each attachment is read
 * once by a job of its own and its text is kept beside the index, so indexing a protocol again never reads a file.
 * The text is part of the attachment's entry and has the attachment's access: who may not download the file does
 * not find it by its text.
 */
import type {
	AttachmentInfo,
	Logger,
	PluginDb,
	Provided,
} from "@tingbok/plugin-sdk";
import { and, eq, notInArray } from "drizzle-orm";
import { attachmentText } from "./schema.ts";
import type { TextExtractor } from "./types.ts";

/** The longest text of an attachment the index takes, in characters: PostgreSQL limits the words of one entry. */
export const EXTRACT_LIMIT = 250_000;

type Extractors = readonly Provided<TextExtractor>[];
type StoredText = typeof attachmentText.$inferSelect;

/** The extractor of a media type: one that names it, else one for all of its kind (`image/*`). */
export function extractorOf(
	extractors: Extractors,
	mime: string,
): Provided<TextExtractor> | undefined {
	const type = mime.split(";")[0]!.trim().toLowerCase();
	const named = (wanted: string) =>
		extractors.find(({ provider }) => provider.mimeTypes.includes(wanted));
	return named(type) ?? named(`${type.split("/")[0]}/*`);
}

/** The stored texts of a protocol's attachments. */
export const storedTexts = (
	db: PluginDb,
	protocolId: string,
): Promise<StoredText[]> =>
	db
		.select()
		.from(attachmentText)
		.where(eq(attachmentText.protocolId, protocolId));

/**
 * What a protocol's attachments contribute: the texts by attachment, from extractors that are enabled now, and the
 * attachments that still have to be read. A text of an earlier version of its extractor serves until the new one
 * is there; a file that could not be read waits for a new version or a rebuild.
 */
export function plannedTexts(
	attachments: readonly AttachmentInfo[],
	stored: readonly StoredText[],
	options: {
		extractors: Extractors;
		versionOf: (extractor: Provided<TextExtractor>) => string;
		maxBytes: number;
	},
): { texts: Map<string, string>; missing: string[] } {
	const texts = new Map<string, string>();
	const missing: string[] = [];
	for (const { id, mime, size } of attachments) {
		const extractor = extractorOf(options.extractors, mime);
		if (extractor === undefined || size > options.maxBytes) continue;
		const row = stored.find(
			(text) => text.attachmentId === id && text.extractor === extractor.key,
		);
		if (row !== undefined) texts.set(id, row.text);
		if (row?.version !== options.versionOf(extractor)) missing.push(id);
	}
	return { texts, missing };
}

/** The text as the index stores it: without control characters, and cut to the limit. */
const cleaned = (text: string): string =>
	text
		.toWellFormed()
		.replace(/\p{Cc}+/gu, " ")
		.trim()
		.slice(0, EXTRACT_LIMIT)
		.toWellFormed();

/** Reads a file with its extractor; `undefined` when it fails or takes too long, which the log says. */
export async function extractText(
	{ key, provider }: Provided<TextExtractor>,
	file: AttachmentInfo & {
		protocolId: string;
		body: ReadableStream<Uint8Array>;
	},
	{ timeoutMs, logger }: { timeoutMs: number; logger: Pick<Logger, "warn"> },
): Promise<string | undefined> {
	const signal = AbortSignal.timeout(timeoutMs);
	const late = new Promise<never>((_resolve, reject) =>
		signal.addEventListener("abort", () => reject(signal.reason as Error)),
	);
	try {
		const text = await Promise.race([
			provider.extract({ ...file, signal }),
			late,
		]);
		return cleaned(text);
	} catch (error) {
		logger.warn(
			{ error, extractor: key, attachment: file.id },
			"The text of an attachment could not be read",
		);
		return undefined;
	}
}

/** Keeps what became of an attachment, in place of what an earlier reading gave. */
export async function storeText(
	db: PluginDb,
	row: typeof attachmentText.$inferInsert,
): Promise<void> {
	await db.insert(attachmentText).values(row).onConflictDoUpdate({
		target: attachmentText.attachmentId,
		set: row,
	});
}

/** Removes the texts of a protocol, except those of the attachments it still has. */
export async function removeTexts(
	db: PluginDb,
	protocolId: string,
	keep: readonly string[] = [],
): Promise<void> {
	await db
		.delete(attachmentText)
		.where(
			and(
				eq(attachmentText.protocolId, protocolId),
				keep.length === 0
					? undefined
					: notInArray(attachmentText.attachmentId, [...keep]),
			),
		);
}
