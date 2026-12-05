/** Errors of the storage module. Messages are for logs and developers, not for users. */
export class StorageError extends Error {
	override name = "StorageError";
}

/** No object, or no `stored_file` row, has this key. */
export class StorageNotFoundError extends StorageError {
	override name = "StorageNotFoundError";
}

/** A key that the storage would not accept (path separators, `..`, empty segments, ...). */
export class InvalidKeyError extends StorageError {
	override name = "InvalidKeyError";
}

/** An upload that breaks the caller's policy: too large, or a type that is not allowed. */
export class UploadRejectedError extends StorageError {
	override name = "UploadRejectedError";

	constructor(readonly reason: "too-large" | "type-not-allowed") {
		super(`Upload rejected: ${reason}`);
	}
}

/**
 * The reservation of an upload was removed before it was committed (the cleanup job abandoned
 * it). The business transaction must roll back.
 */
export class StagedFileGoneError extends StorageError {
	override name = "StagedFileGoneError";
}

/** A signed link that is malformed, has a bad signature or has expired. */
export class InvalidLinkError extends StorageError {
	override name = "InvalidLinkError";
}
