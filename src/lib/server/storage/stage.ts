/**
 * The upload helper (SPEC §4.16, §10.3): checks an upload against the caller's policy, reserves
 * its row and writes the bytes. The caller then commits the staged file in its business
 * transaction with `commitStoredFile`. Nothing is reserved for an upload that breaks the policy.
 */
import { createHash } from "node:crypto";
import {
	abandonReservation,
	reserveStoredFile,
	type StagedFile,
	type StoredFileDeps,
} from "./stored-file.ts";
import { UploadRejectedError } from "./errors.ts";

/** The types an upload may declare, as the caller's policy lists them. */
export const DOCUMENT_TYPES = [
	"application/pdf",
	"text/plain",
	"text/markdown",
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	"application/vnd.openxmlformats-officedocument.presentationml.presentation",
	"application/vnd.oasis.opendocument.text",
	"application/vnd.oasis.opendocument.spreadsheet",
	"application/vnd.oasis.opendocument.presentation",
] as const;

/** Raster images: the types the document can embed (SPEC §4.16). */
export const IMAGE_TYPES = [
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
] as const;

export const ARCHIVE_TYPES = [
	"application/zip",
	"application/gzip",
	"application/x-tar",
] as const;

/** Defaults from the confirmed plan (Q7): 25 MB; documents, images and archives. */
export const DEFAULT_UPLOAD_POLICY: UploadPolicy = {
	maxBytes: 25 * 1024 * 1024,
	mimeTypes: [...DOCUMENT_TYPES, ...IMAGE_TYPES, ...ARCHIVE_TYPES],
};

export type UploadPolicy = {
	maxBytes: number;
	mimeTypes: readonly string[];
};

/** The media type without parameters, lower-cased: `Image/PNG; charset=x` becomes `image/png`. */
export function normalizeMime(declared: string): string {
	return declared.split(";")[0]!.trim().toLowerCase();
}

export type StageUploadInput = {
	kind: string;
	/** The media type the client declared. */
	declaredMime: string;
	body: AsyncIterable<Uint8Array>;
	policy: UploadPolicy;
};

/**
 * Steps 1 and 2 of the protocol: checks the declared type, reads the body up to `maxBytes`,
 * reserves the row and writes the object. A write that fails abandons the reservation.
 */
export async function stageUpload(
	deps: StoredFileDeps,
	input: StageUploadInput,
): Promise<StagedFile> {
	const mime = normalizeMime(input.declaredMime);
	if (!input.policy.mimeTypes.includes(mime)) {
		throw new UploadRejectedError("type-not-allowed");
	}
	const bytes = await readWithin(input.body, input.policy.maxBytes);
	const sha256 = createHash("sha256").update(bytes).digest("hex");
	const reserved = await reserveStoredFile(deps, { kind: input.kind, mime });
	try {
		await deps.storage.put(reserved.storageKey, bytes, { mime });
	} catch (error) {
		// The original error is the one to report; if the abandon fails too, cleanup removes the
		// row after its grace period.
		await abandonReservation(deps, reserved.id).catch(() => undefined);
		throw error;
	}
	return { ...reserved, mime, size: bytes.byteLength, sha256 };
}

async function readWithin(
	body: AsyncIterable<Uint8Array>,
	maxBytes: number,
): Promise<Uint8Array> {
	const chunks: Uint8Array[] = [];
	let total = 0;
	for await (const chunk of body) {
		total += chunk.byteLength;
		if (total > maxBytes) throw new UploadRejectedError("too-large");
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}
