/**
 * The local-disk adapter (ADR 0026): objects are files under one directory that every
 * instance mounts. `put` writes a temporary file under `<root>/.tmp/`, syncs it, and renames it to
 * the final path, so a reader sees the old object or the whole new one. Keys are validated before
 * they touch the disk (keys.ts), which keeps every path inside the root.
 */
import { createReadStream } from "node:fs";
import {
	copyFile,
	mkdir,
	open,
	readdir,
	rename,
	rm,
	stat,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Temporal } from "#lib/time/temporal.ts";
import { uuidv7 } from "../db/uuid.ts";
import { StorageNotFoundError } from "./errors.ts";
import { assertValidKey, TEMPORARY_PREFIX } from "./keys.ts";
import { signLocalLink } from "./links.ts";
import type { Storage, StorageObject, StoredBytes } from "./types.ts";

/** The path that a signed link to a local object starts with. */
export const LOCAL_LINK_PATH = "/storage/";

export type LocalStorageOptions = {
	/** The directory that holds every object (an absolute path). */
	dir: string;
	/** The key that signs links, derived from the settings key. */
	linkKey: string;
	clock: () => Temporal.Instant;
};

export function createLocalStorage({
	dir,
	linkKey,
	clock,
}: LocalStorageOptions): Storage {
	const root = resolve(dir);

	/** The path of a key under the root; a valid key cannot leave it (keys.ts). */
	function pathOf(key: string): string {
		assertValidKey(key);
		return join(root, key);
	}

	/** Lets `write` fill a temporary file and renames it to the key's path. */
	async function place(
		key: string,
		write: (temporary: string) => Promise<void>,
	): Promise<void> {
		const path = pathOf(key);
		const temporary = join(root, TEMPORARY_PREFIX, uuidv7());
		await mkdir(dirname(temporary), { recursive: true });
		try {
			await write(temporary);
			await mkdir(dirname(path), { recursive: true });
			await rename(temporary, path);
		} catch (error) {
			// Whatever failed, the temporary file must not stay behind to be found later.
			await rm(temporary, { force: true });
			throw error;
		}
	}

	return {
		async put(key, bytes) {
			await place(key, (temporary) => writeSynced(temporary, bytes));
		},

		async putFile(key, source) {
			await place(key, (temporary) => copySynced(source, temporary));
		},

		async get(key) {
			const path = pathOf(key);
			let size: number;
			try {
				size = (await stat(path)).size;
			} catch (error) {
				if (isMissing(error)) {
					throw new StorageNotFoundError(`No stored object for key ${key}`);
				}
				throw error;
			}
			return { body: createReadStream(path), size } satisfies StoredBytes;
		},

		async delete(key) {
			await rm(pathOf(key), { force: true });
		},

		list() {
			return walk(root, "");
		},

		async signedLink(key, { expiresInSeconds }) {
			pathOf(key);
			const expiresAt = Math.floor(
				clock().add({ seconds: expiresInSeconds }).epochMilliseconds / 1000,
			);
			return `${LOCAL_LINK_PATH}${signLocalLink(key, expiresAt, linkKey)}`;
		},
	};
}

/** Writes the bytes and syncs them to disk before the file is renamed into place. */
async function writeSynced(path: string, bytes: Uint8Array): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	const handle = await open(path, "wx");
	try {
		await handle.writeFile(bytes);
		await handle.sync();
	} finally {
		await handle.close();
	}
}

/** Copies a file and syncs the copy to disk before it is renamed into place. */
async function copySynced(source: string, path: string): Promise<void> {
	await copyFile(source, path);
	const handle = await open(path, "r+");
	try {
		await handle.sync();
	} finally {
		await handle.close();
	}
}

/** Every file under `directory`, with keys relative to the root. A missing directory is empty. */
async function* walk(
	directory: string,
	prefix: string,
): AsyncGenerator<StorageObject> {
	let entries;
	try {
		entries = await readdir(directory, { withFileTypes: true });
	} catch (error) {
		if (isMissing(error)) return;
		throw error;
	}
	for (const entry of entries) {
		const key = `${prefix}${entry.name}`;
		const path = join(directory, entry.name);
		if (entry.isDirectory()) {
			yield* walk(path, `${key}/`);
		} else {
			let mtimeMs: number;
			try {
				({ mtimeMs } = await stat(path));
			} catch (error) {
				// Removed since the listing (a cleanup job runs beside the sweep): no longer an object.
				if (isMissing(error)) continue;
				throw error;
			}
			yield {
				key,
				lastModified: Temporal.Instant.fromEpochMilliseconds(
					Math.floor(mtimeMs),
				),
			};
		}
	}
}

function isMissing(error: unknown): boolean {
	return (error as NodeJS.ErrnoException).code === "ENOENT";
}
