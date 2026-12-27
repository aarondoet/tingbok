/*
 * The protocols and their attachments, projected into the index. The search plugin reads them through
 * `ctx.protocols` (the public text for the public entry, the full text for the internal one) and
 * `ctx.attachments`, so a protocol
 * is indexed from exactly what its readers may see. Protocols are indexed in every status, from their
 * current text; the anonymous flag is set only on the public entry of a published protocol whose type allows
 * anonymous reading.
 *
 * Two steps, so that no read runs inside a write: `loadProtocol` reads everything from the host, then
 * `applyProtocol` writes the rows in the plugin's transaction.
 */
import type {
	AttachmentInfo,
	Attachments,
	PluginDb,
	ProtocolReader,
	ProtocolSummary,
	TextService,
} from "@tingbok/plugin-sdk";
import { and, eq, notInArray } from "drizzle-orm";
import { deleteEntries, type EntryRow, writeEntry } from "./entries.ts";
import { removeTexts } from "./extraction.ts";
import type { SearchLanguage } from "./language.ts";
import { searchEntry } from "./schema.ts";

/** The kinds of the core content, registered by the search plugin itself. */
export const PROTOCOL_KIND = "builtin:search/protocol";
export const ATTACHMENT_KIND = "builtin:search/attachment";
export const PLUGIN_ID = "builtin:search";

/** The source key of a protocol. */
export const protocolSource = (protocolId: string): string =>
	`${PROTOCOL_KIND}:${protocolId}`;

/** The source key of an attachment. */
export const attachmentSource = (attachmentId: string): string =>
	`${ATTACHMENT_KIND}:${attachmentId}`;

/** The date of a protocol as `YYYY-MM-DD`. */
const dayOf = (summary: ProtocolSummary): string =>
	summary.date.toString().slice(0, 10);

/** The page a protocol's results link to. */
export const protocolPath = (slug: string): string => `/protocols/${slug}`;

/** Everything the index takes from one protocol, read from the host. */
export interface LoadedProtocol {
	summary: ProtocolSummary;
	typeName: string;
	anonymousRead: boolean;
	/** The public version of the text. */
	publicText: string;
	/** The full text, present when the protocol has internal parts. */
	internalText?: string;
	attachments: AttachmentInfo[];
}

/** Reads a protocol for the index; `undefined` when it does not exist. */
export async function loadProtocol(
	{
		protocols,
		attachments,
	}: { protocols: ProtocolReader; attachments: Pick<Attachments, "list"> },
	protocolId: string,
): Promise<LoadedProtocol | undefined> {
	const summary = await protocols.get(protocolId);
	if (summary === undefined) return undefined;
	const type = await protocols.getType(summary.typeId);
	const publicText =
		(await protocols.readText(protocolId, { version: "public" })) ?? "";
	const internalText = summary.hasInternal
		? ((await protocols.readText(protocolId, { version: "internal" })) ?? "")
		: undefined;
	return {
		summary,
		typeName: type?.name ?? summary.typeId,
		anonymousRead: type?.anonymousRead ?? false,
		publicText,
		...(internalText === undefined ? {} : { internalText }),
		attachments: await attachments.list(protocolId),
	};
}

/** The fields every protocol entry shares, whatever its access level. */
function protocolFields(
	loaded: LoadedProtocol,
	language: SearchLanguage,
	access: "public" | "internal",
	anonymous: boolean,
) {
	const { summary } = loaded;
	return {
		sourceKey: protocolSource(summary.id),
		access,
		kind: PROTOCOL_KIND,
		pluginId: PLUGIN_ID,
		protocolId: summary.id,
		audienceTypeIds: [summary.typeId],
		audienceAuthenticated: false,
		languageTypeId: summary.typeId,
		language,
		title: (summary.title ?? `${loaded.typeName} ${dayOf(summary)}`).slice(
			0,
			300,
		),
		url: protocolPath(summary.slug),
		linkPermission:
			access === "internal"
				? "core:protocol.read-internal"
				: "core:protocol.read",
		date: dayOf(summary),
		facets: { status: summary.status },
		badges: [],
		anonymous,
	};
}

/**
 * Writes the rows of one protocol from what `loadProtocol` read: the public entry, the internal one when the
 * protocol has internal parts (else it is removed), and its attachments with their texts (the stale ones are
 * removed).
 */
export async function applyProtocol(
	db: PluginDb,
	toPlainText: TextService["toPlainText"],
	loaded: LoadedProtocol,
	language: SearchLanguage,
	texts: ReadonlyMap<string, string>,
): Promise<void> {
	const published = loaded.summary.status === "published";
	const anonymous = published && loaded.anonymousRead;
	const pub = toPlainText(loaded.publicText);
	await writeEntry(
		db,
		{
			...protocolFields(loaded, language, "public", anonymous),
			headings: pub.headings,
			body: pub.body,
		} as EntryRow,
		"",
	);
	if (loaded.internalText === undefined) {
		await deleteEntries(db, protocolSource(loaded.summary.id), "internal");
	} else {
		const full = toPlainText(loaded.internalText);
		await writeEntry(
			db,
			{
				...protocolFields(loaded, language, "internal", false),
				headings: full.headings,
				body: full.body,
			} as EntryRow,
			"",
		);
	}
	const keep: string[] = [];
	for (const attachment of loaded.attachments) {
		const key = `${ATTACHMENT_KIND}:${attachment.id}`;
		keep.push(key);
		await writeEntry(
			db,
			{
				...attachmentRow(loaded, attachment, language, key),
				body: texts.get(attachment.id) ?? "",
			},
			"",
		);
	}
	await removeTexts(
		db,
		loaded.summary.id,
		loaded.attachments.map(({ id }) => id),
	);
	await removeStaleAttachments(db, loaded.summary.id, keep);
}

/** The entry of an attachment without its text: its file name as the title, the protocol's type as the audience. */
function attachmentRow(
	loaded: LoadedProtocol,
	attachment: { name: string; access: "public" | "internal" },
	language: SearchLanguage,
	key: string,
): EntryRow {
	const fields = protocolFields(loaded, language, attachment.access, false);
	return {
		...fields,
		sourceKey: key,
		kind: ATTACHMENT_KIND,
		title: attachment.name.slice(0, 300),
		// The name's words as text: the parser reads `Scan.xlsx` as one file token, not as the word `scan`.
		headings: attachment.name.replace(/[._-]+/g, " ").slice(0, 300),
		body: "",
		url: `${protocolPath(loaded.summary.slug)}#attachments`,
		facets: {},
		linkPermission: fields.linkPermission,
	} as EntryRow;
}

/** Removes the attachment entries of a protocol that it no longer has. */
async function removeStaleAttachments(
	db: PluginDb,
	protocolId: string,
	keep: readonly string[],
): Promise<void> {
	await db
		.delete(searchEntry)
		.where(
			and(
				eq(searchEntry.protocolId, protocolId),
				eq(searchEntry.kind, ATTACHMENT_KIND),
				keep.length === 0
					? undefined
					: notInArray(searchEntry.sourceKey, [...keep]),
			),
		);
}

/** Removes everything a protocol contributed: its entries, its attachments' and their texts. */
export async function removeProtocol(
	db: PluginDb,
	protocolId: string,
): Promise<void> {
	await db.delete(searchEntry).where(eq(searchEntry.protocolId, protocolId));
	await removeTexts(db, protocolId);
}
