/*
 * A plugin's own files (`ctx.storage`): each key of a plugin names one stored file. The bytes go
 * through the stored-file protocol (ADR 0026): the object is written under a key the server chooses,
 * and a `plugin_file` row links the plugin's key to the committed `stored_file` row in the same
 * transaction that marks the file it replaces, or the file it deletes, as `deleting`. The cleanup job
 * removes those objects. A plugin never names a storage path.
 */
import { Readable } from "node:stream";
import { and, asc, eq, gt, like, sql } from "drizzle-orm";
import type { ServerContext, StoredFileInfo } from "@tingbok/plugin-sdk";
import type { Database, Transaction } from "../db/client.ts";
import { pluginFile } from "../db/schema/plugin-file.ts";
import { storedFile } from "../db/schema/stored-file.ts";
import { readBytes } from "../pdf/attachment-source.ts";
import { StorageNotFoundError, InvalidKeyError } from "../storage/errors.ts";
import { normalizeMime, stageUpload } from "../storage/stage.ts";
import {
	commitStoredFile,
	markStoredFileDeleting,
	type StoredFileDeps,
} from "../storage/stored-file.ts";
import type { Storage } from "../storage/types.ts";
import type { Temporal } from "#lib/time/temporal.ts";

/** The largest file a plugin may store, in bytes. */
export const PLUGIN_FILE_MAX_BYTES = 64 * 1024 * 1024;

/** The plugin's storage: what it needs from the instance. */
export type PluginFileDeps = {
	database: Database;
	storage: Storage;
	pendingGraceSeconds: number;
	clock: () => Temporal.Instant;
};

/** The `kind` of the plugin's stored files: `plugin-<namespace>-<name>`. */
export function pluginFileKind(pluginId: string): string {
	return `plugin-${pluginId.replace(":", "-")}`;
}

/** A plugin's key: one to 512 characters, none of them a control character. */
export function assertPluginKey(key: string): void {
	if (key.length === 0 || key.length > 512 || hasControlCharacter(key)) {
		throw new InvalidKeyError("Invalid plugin storage key");
	}
}

function hasControlCharacter(text: string): boolean {
	for (let index = 0; index < text.length; index += 1) {
		const code = text.charCodeAt(index);
		if (code < 0x20 || code === 0x7f) return true;
	}
	return false;
}

/** The stored-file dependencies of the plugin file steps. */
function storedFileDeps(deps: PluginFileDeps): StoredFileDeps {
	return {
		database: deps.database,
		storage: deps.storage,
		pendingGraceSeconds: deps.pendingGraceSeconds,
		clock: deps.clock,
	};
}

/**
 * Serialises the writers of one key: a transaction-scoped advisory lock on the plugin and the key, so
 * two replacements or a replacement and a deletion never retire the same file twice.
 */
async function lockKey(tx: Transaction, pluginId: string, key: string) {
	// raw-sql: a transaction-scoped advisory lock on (plugin, key); Drizzle has no helper for it.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${pluginId}\u001f${key}`}, 0))`,
	);
}

/** Stores `data` under the plugin's `key`, replacing the file the key named before. */
export async function putPluginFile(
	deps: PluginFileDeps,
	pluginId: string,
	key: string,
	data: Uint8Array,
	options: { contentType?: string } = {},
): Promise<void> {
	assertPluginKey(key);
	if (data.byteLength > PLUGIN_FILE_MAX_BYTES) {
		throw new InvalidKeyError("The plugin file is too large");
	}
	const mime = normalizeMime(options.contentType ?? "application/octet-stream");
	const staged = await stageUpload(storedFileDeps(deps), {
		kind: pluginFileKind(pluginId),
		declaredMime: mime,
		body: (async function* () {
			yield data;
		})(),
		policy: { maxBytes: PLUGIN_FILE_MAX_BYTES, mimeTypes: [mime] },
	});
	await deps.database.transaction(async (tx) => {
		await commitStoredFile(tx, staged);
		await lockKey(tx, pluginId, key);
		const [previous] = await tx
			.select({ fileId: pluginFile.fileId })
			.from(pluginFile)
			.where(and(eq(pluginFile.pluginId, pluginId), eq(pluginFile.key, key)));
		await tx
			.insert(pluginFile)
			.values({ pluginId, key, fileId: staged.id })
			.onConflictDoUpdate({
				target: [pluginFile.pluginId, pluginFile.key],
				set: { fileId: staged.id },
			});
		if (previous !== undefined) {
			await markStoredFileDeleting(tx, previous.fileId, deps.clock());
		}
	});
}

/** The committed file the plugin's `key` names, opened with `open`; `undefined` when there is none. */
async function openPluginFile<T>(
	deps: PluginFileDeps,
	pluginId: string,
	key: string,
	open: (storageKey: string, mime: string) => Promise<T>,
): Promise<T | undefined> {
	assertPluginKey(key);
	const [row] = await deps.database
		.select({ storageKey: storedFile.storageKey, mime: storedFile.mime })
		.from(pluginFile)
		.innerJoin(storedFile, eq(storedFile.id, pluginFile.fileId))
		.where(
			and(
				eq(pluginFile.pluginId, pluginId),
				eq(pluginFile.key, key),
				eq(storedFile.state, "committed"),
			),
		);
	if (row === undefined) return undefined;
	try {
		return await open(row.storageKey, row.mime);
	} catch (error) {
		if (error instanceof StorageNotFoundError) return undefined;
		throw error;
	}
}

/** The bytes the plugin's `key` names, or `undefined` when there is no such file. */
export function getPluginFile(
	deps: PluginFileDeps,
	pluginId: string,
	key: string,
): Promise<Uint8Array | undefined> {
	return openPluginFile(deps, pluginId, key, (storageKey) =>
		readBytes(deps.storage, storageKey),
	);
}

/** The file the plugin's `key` names as a stream, or `undefined` when there is no such file. */
export function readPluginFile(
	deps: PluginFileDeps,
	pluginId: string,
	key: string,
): ReturnType<ServerContext["storage"]["read"]> {
	return openPluginFile(deps, pluginId, key, async (storageKey, mime) => {
		const { body, size } = await deps.storage.get(storageKey);
		return { key, size, contentType: mime, body: webStream(body) };
	});
}

/** A stream of the storage as the web's streams, which a `Response` takes. */
export function webStream(body: Readable): ReadableStream<Uint8Array> {
	return Readable.toWeb(body) as ReadableStream<Uint8Array>;
}

/** The most files one call lists, and how many it lists when it is not told. */
const LIST_MAX = 1000;
const LIST_DEFAULT = 100;

/** The plugin's committed files in the order of their keys. */
export async function listPluginFiles(
	deps: PluginFileDeps,
	pluginId: string,
	{
		prefix = "",
		after,
		limit = LIST_DEFAULT,
	}: { prefix?: string; after?: string; limit?: number } = {},
): Promise<StoredFileInfo[]> {
	if (!Number.isInteger(limit) || limit < 1 || limit > LIST_MAX) {
		throw new RangeError(`The limit must be 1 to ${LIST_MAX}`);
	}
	const rows = await deps.database
		.select({
			key: pluginFile.key,
			size: storedFile.size,
			contentType: storedFile.mime,
		})
		.from(pluginFile)
		.innerJoin(storedFile, eq(storedFile.id, pluginFile.fileId))
		.where(
			and(
				eq(pluginFile.pluginId, pluginId),
				eq(storedFile.state, "committed"),
				like(pluginFile.key, `${prefix.replace(/[\\%_]/g, "\\$&")}%`),
				after === undefined ? undefined : gt(pluginFile.key, after),
			),
		)
		.orderBy(asc(pluginFile.key))
		.limit(limit);
	// A committed file has a size.
	return rows.map((row) => ({ ...row, size: row.size! }));
}

/** Removes the plugin's `key`; a key without a file is not an error. */
export async function deletePluginFile(
	deps: PluginFileDeps,
	pluginId: string,
	key: string,
): Promise<void> {
	assertPluginKey(key);
	await deps.database.transaction(async (tx) => {
		await lockKey(tx, pluginId, key);
		const [link] = await tx
			.select({ fileId: pluginFile.fileId })
			.from(pluginFile)
			.where(and(eq(pluginFile.pluginId, pluginId), eq(pluginFile.key, key)));
		if (link === undefined) return;
		await tx
			.delete(pluginFile)
			.where(and(eq(pluginFile.pluginId, pluginId), eq(pluginFile.key, key)));
		await markStoredFileDeleting(tx, link.fileId, deps.clock());
	});
}

/**
 * The plugin's `ctx.storage` over the instance's dependencies, which are read at each call (the
 * instance's services start after the plugins are set up).
 */
export function pluginFileStorage(
	pluginId: string,
	deps: () => PluginFileDeps,
): ServerContext["storage"] {
	return {
		put: (key, data, options) =>
			putPluginFile(deps(), pluginId, key, data, options),
		get: (key) => getPluginFile(deps(), pluginId, key),
		read: (key) => readPluginFile(deps(), pluginId, key),
		list: (options) => listPluginFiles(deps(), pluginId, options),
		delete: (key) => deletePluginFile(deps(), pluginId, key),
	};
}
