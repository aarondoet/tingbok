/**
 * The storage interface. Both adapters, the local directory and S3, implement it and
 * pass the same contract tests. Callers use it through `stored_file` (ADR 0026), never directly.
 */
import type { Readable } from "node:stream";
import type { Temporal } from "#lib/time/temporal.ts";

/** An object in storage, for the orphan sweep. */
export type StorageObject = {
	key: string;
	lastModified: Temporal.Instant;
};

/** A stored object, read as a stream. `size` is its length in bytes. */
export type StoredBytes = {
	body: Readable;
	size: number;
};

export interface Storage {
	/**
	 * Writes the object under `key`, replacing any object with that key. The write is atomic: a
	 * reader sees the old object or the whole new one, never a part. Throws when the key is invalid.
	 */
	put(key: string, bytes: Uint8Array, options: { mime: string }): Promise<void>;

	/**
	 * Writes a file of the local disk under `key`, as atomic as `put` but streamed, so its size is not
	 * bounded by the memory. Throws when the key is invalid or the file cannot be read.
	 */
	putFile(key: string, path: string, options: { mime: string }): Promise<void>;

	/** Reads an object. Throws `StorageNotFoundError` when there is none. */
	get(key: string): Promise<StoredBytes>;

	/** Removes an object. Removing a missing object is not an error. */
	delete(key: string): Promise<void>;

	/** Every object, in no particular order. */
	list(): AsyncIterable<StorageObject>;

	/** A link to the object that expires after `expiresInSeconds`. */
	signedLink(
		key: string,
		options: { expiresInSeconds: number },
	): Promise<string>;
}
