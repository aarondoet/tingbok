/*
 * One protocol as files in a ZIP (ADR 0073): its texts, its attachments and a manifest that describes them.
 * The protocol ZIP is one such folder at the archive's root; the instance export holds one per protocol. The
 * texts come from `readProtocolText`, so an actor never gets more than their level allows.
 */
import type { Database } from "../db/client.ts";
import type { AttachmentAccess } from "../attachments/service.ts";
import { dateTextOf } from "../protocols/list.ts";
import type { ProtocolStatus } from "../protocols/list.ts";
import type { TextVersion } from "../protocol-access/index.ts";
import { StorageNotFoundError } from "../storage/errors.ts";
import type { Storage } from "../storage/types.ts";
import type { Temporal } from "#lib/time/temporal.ts";
import type { ZipWriter } from "./zip.ts";

export const PROTOCOL_FORMAT = "tingbok-protocol";
/** Raised when an older reader would misread the files; an addition keeps it. */
export const PROTOCOL_FORMAT_VERSION = 1;

/** `manifest.json` of a protocol folder. It names no users, and no internal attachment in a public folder. */
export type ProtocolManifest = {
	format: typeof PROTOCOL_FORMAT;
	formatVersion: number;
	createdAt: string;
	/** The version of the app that wrote it. */
	version: string;
	protocol: {
		id: string;
		slug: string;
		status: ProtocolStatus;
		type: { id: string; name: string; shortName: string };
		/** `YYYY-MM-DD`, or `YYYY-MM-DD HH:mm` when the start is known. */
		date: string;
		publishedAt: string | null;
	};
	texts: { version: TextVersion; path: string }[];
	attachments: {
		name: string;
		access: AttachmentAccess;
		mime: string;
		size: number;
		sha256: string;
		createdAt: string;
		/** Null when the file is missing from storage. */
		path: string | null;
	}[];
};

/** The protocol as the manifest needs it. */
export type FolderProtocol = {
	id: string;
	slug: string;
	status: ProtocolStatus;
	startsAtLocal: Temporal.PlainDateTime | null;
	dateOnly: boolean;
	publishedAt: Temporal.Instant | null;
	type: { id: string; name: string; shortName: string };
};

/** The protocol row a folder is written from, by its id or its slug. */
export function folderProtocol(
	database: Database,
	where: { id: string } | { slug: string },
): Promise<(FolderProtocol & { typeId: string }) | undefined> {
	return database.query.protocol.findFirst({
		columns: {
			id: true,
			slug: true,
			typeId: true,
			status: true,
			startsAtLocal: true,
			dateOnly: true,
			publishedAt: true,
		},
		with: { type: { columns: { id: true, name: true, shortName: true } } },
		where,
	});
}

/** Whether compressing helps: text only, the other types attachments have are compressed already. */
const isText = (mime: string): boolean => mime.startsWith("text/");

export type FolderInput = {
	zip: ZipWriter;
	/** The folder's path with a trailing slash, or the empty string for the archive's root. */
	prefix: string;
	protocol: FolderProtocol;
	/** The texts to write, already read for the actor. */
	texts: readonly { version: TextVersion; text: string }[];
	/** Whether the internal attachments are included. */
	internal: boolean;
	createdAt: Temporal.Instant;
	appVersion: string;
};

/** Writes the folder. Resolves with the paths of the attachments whose bytes are missing from storage. */
export async function writeProtocolFolder(
	deps: { database: Database; storage: Storage },
	input: FolderInput,
): Promise<string[]> {
	const { zip, prefix, protocol } = input;
	const texts: ProtocolManifest["texts"] = [];
	for (const { version, text } of input.texts) {
		const path = `protocol.${version}.md`;
		await zip.add(`${prefix}${path}`, text, { compress: true });
		texts.push({ version, path });
	}
	const rows = await deps.database.query.protocolAttachment.findMany({
		where: {
			protocolId: protocol.id,
			...(input.internal ? {} : { access: "public" as const }),
			file: { state: "committed" },
		},
		with: { file: true },
		orderBy: { name: "asc" },
	});
	const missing: string[] = [];
	const attachments: ProtocolManifest["attachments"] = [];
	for (const { name, access, createdAt, file } of rows) {
		const path = `attachments/${name}`;
		const written = await addStoredFile(deps.storage, zip, {
			path: `${prefix}${path}`,
			storageKey: file.storageKey,
			mime: file.mime,
		});
		if (!written) missing.push(`${prefix}${path}`);
		attachments.push({
			name,
			access,
			mime: file.mime,
			// A committed file has its size and digest (a check constraint of the table).
			size: file.size!,
			sha256: file.sha256!,
			createdAt: createdAt.toString(),
			path: written ? path : null,
		});
	}
	const manifest: ProtocolManifest = {
		format: PROTOCOL_FORMAT,
		formatVersion: PROTOCOL_FORMAT_VERSION,
		createdAt: input.createdAt.toString(),
		version: input.appVersion,
		protocol: {
			id: protocol.id,
			slug: protocol.slug,
			status: protocol.status,
			type: {
				id: protocol.type.id,
				name: protocol.type.name,
				shortName: protocol.type.shortName,
			},
			date: dateTextOf(protocol),
			publishedAt: protocol.publishedAt?.toString() ?? null,
		},
		texts,
		attachments,
	};
	await zip.add(`${prefix}manifest.json`, jsonText(manifest), {
		compress: true,
	});
	return missing;
}

/** Adds a stored file's bytes; false (and no entry) when its object is gone. */
export async function addStoredFile(
	storage: Storage,
	zip: ZipWriter,
	file: { path: string; storageKey: string; mime: string },
): Promise<boolean> {
	let body;
	try {
		({ body } = await storage.get(file.storageKey));
	} catch (error) {
		if (error instanceof StorageNotFoundError) return false;
		throw error;
	}
	await zip.add(file.path, body, { compress: isText(file.mime) });
	return true;
}

/** A manifest as people can read it. */
export function jsonText(value: unknown): string {
	return `${JSON.stringify(value, null, "\t")}\n`;
}
