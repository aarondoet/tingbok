/**
 * The upload helper: checks an upload against the caller's policy, reserves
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

/** Raster images: the types the document can embed. */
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
	return stage(
		deps,
		{ kind: input.kind, mime, size: bytes.byteLength, sha256 },
		(key) => deps.storage.put(key, bytes, { mime }),
	);
}

/**
 * The same for a file the server wrote to its own disk (an instance export): streamed, not held in memory.
 * The caller measured the size and the digest while it wrote the file.
 */
export function stageFile(
	deps: StoredFileDeps,
	{ path, ...facts }: StagedFacts & { path: string },
): Promise<StagedFile> {
	return stage(deps, facts, (key) =>
		deps.storage.putFile(key, path, { mime: facts.mime }),
	);
}

type StagedFacts = { kind: string; mime: string; size: number; sha256: string };

/** Reserves the row and writes the object. A write that fails abandons the reservation. */
async function stage(
	deps: StoredFileDeps,
	{ kind, mime, size, sha256 }: StagedFacts,
	write: (key: string) => Promise<void>,
): Promise<StagedFile> {
	const reserved = await reserveStoredFile(deps, { kind, mime });
	try {
		await write(reserved.storageKey);
	} catch (error) {
		// The original error is the one to report; if the abandon fails too, cleanup removes the
		// row after its grace period.
		await abandonReservation(deps, reserved.id).catch(() => undefined);
		throw error;
	}
	return { ...reserved, mime, size, sha256 };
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
