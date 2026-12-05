/*
 * Storage keys (ADR 0026). The server chooses every key, so a client can never name a path. A key
 * is one or more segments separated by `/`; a segment is letters, digits, `.`, `_` or `-`, and is
 * neither `.` nor `..`. That excludes absolute paths, backslashes, empty segments and NUL bytes.
 */
import { uuidv7 } from "../db/uuid.ts";
import { InvalidKeyError } from "./errors.ts";

/** The prefix of committed objects. */
export const OBJECTS_PREFIX = "files";

/** The directory of the local adapter's temporary files (inside the storage root). */
export const TEMPORARY_PREFIX = ".tmp";

const SEGMENT = /^[A-Za-z0-9._-]{1,128}$/;
const MAX_KEY_LENGTH = 512;

/** Throws an `InvalidKeyError` unless the key has the form described above. */
export function assertValidKey(key: string): void {
	if (key.length === 0 || key.length > MAX_KEY_LENGTH) {
		throw new InvalidKeyError(`Invalid storage key length: ${key.length}`);
	}
	for (const segment of key.split("/")) {
		if (!SEGMENT.test(segment) || segment === "." || segment === "..") {
			throw new InvalidKeyError("Invalid storage key");
		}
	}
}

/** A new key for a committed object: `files/<uuidv7>`. */
export function newObjectKey(): string {
	return `${OBJECTS_PREFIX}/${uuidv7()}`;
}

/** A new name for a temporary file of the local adapter: `.tmp/<uuidv7>`. */
export function newTemporaryKey(): string {
	return `${TEMPORARY_PREFIX}/${uuidv7()}`;
}
