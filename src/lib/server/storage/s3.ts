/**
 * The S3 adapter (ADR 0026): objects in one bucket of an S3 or S3-compatible server,
 * through the AWS SDK for JavaScript v3. A PUT is atomic on the server, so `put` writes the final
 * key directly. Signed links are presigned GET URLs.
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import {
	DeleteObjectCommand,
	GetObjectCommand,
	ListObjectsV2Command,
	PutObjectCommand,
	S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { instantFromDate } from "#lib/time/interop.ts";
import { assertValidKey } from "./keys.ts";
import { StorageError, StorageNotFoundError } from "./errors.ts";
import type { Storage, StorageObject, StoredBytes } from "./types.ts";

export type S3StorageOptions = {
	endpoint: string | undefined;
	region: string;
	bucket: string;
	accessKeyId: string;
	secretAccessKey: string;
	forcePathStyle: boolean;
};

/** The smallest part of a multipart upload; larger files use larger parts, to stay below `MAX_PARTS`. */
const PART_BYTES = 16 * 1024 * 1024;
/** S3 allows 10 000 parts; a little room for the rounding. */
const MAX_PARTS = 9_000;

/** The part size for a file of `size` bytes. */
export function partSizeOf(size: number): number {
	return Math.max(PART_BYTES, Math.ceil(size / MAX_PARTS));
}

export function createS3Storage(options: S3StorageOptions): Storage {
	const { bucket } = options;
	const client = new S3Client({
		...(options.endpoint ? { endpoint: options.endpoint } : {}),
		region: options.region,
		forcePathStyle: options.forcePathStyle,
		credentials: {
			accessKeyId: options.accessKeyId,
			secretAccessKey: options.secretAccessKey,
		},
		// Only send checksums a server asks for: several S3-compatible servers reject the defaults.
		requestChecksumCalculation: "WHEN_REQUIRED",
		responseChecksumValidation: "WHEN_REQUIRED",
	});

	return {
		async put(key, bytes, { mime }) {
			assertValidKey(key);
			await client.send(
				new PutObjectCommand({
					Bucket: bucket,
					Key: key,
					Body: bytes,
					ContentLength: bytes.byteLength,
					ContentType: mime,
				}),
			);
		},

		async putFile(key, path, { mime }) {
			assertValidKey(key);
			const { size } = await stat(path);
			// The object appears when the upload completes; a failed upload removes its parts.
			await new Upload({
				client,
				params: {
					Bucket: bucket,
					Key: key,
					Body: createReadStream(path),
					ContentType: mime,
				},
				partSize: partSizeOf(size),
				queueSize: 2,
			}).done();
		},

		async get(key) {
			assertValidKey(key);
			let output;
			try {
				output = await client.send(
					new GetObjectCommand({ Bucket: bucket, Key: key }),
				);
			} catch (error) {
				if (isNoSuchKey(error)) {
					throw new StorageNotFoundError(`No stored object for key ${key}`);
				}
				throw error;
			}
			const { Body: body, ContentLength: size } = output;
			if (!(body instanceof Readable) || size === undefined) {
				throw new StorageError(`The server returned no body for ${key}`);
			}
			return { body, size } satisfies StoredBytes;
		},

		async delete(key) {
			assertValidKey(key);
			await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
		},

		list() {
			return listAll(client, bucket);
		},

		async signedLink(key, { expiresInSeconds }) {
			assertValidKey(key);
			return getSignedUrl(
				client,
				new GetObjectCommand({ Bucket: bucket, Key: key }),
				{ expiresIn: expiresInSeconds },
			);
		},
	};
}

async function* listAll(
	client: S3Client,
	bucket: string,
): AsyncGenerator<StorageObject> {
	let continuationToken: string | undefined;
	do {
		const page = await client.send(
			new ListObjectsV2Command({
				Bucket: bucket,
				ContinuationToken: continuationToken,
			}),
		);
		for (const item of page.Contents ?? []) {
			if (item.Key === undefined || item.LastModified === undefined) continue;
			yield {
				key: item.Key,
				lastModified: instantFromDate(item.LastModified),
			};
		}
		continuationToken = page.IsTruncated
			? page.NextContinuationToken
			: undefined;
	} while (continuationToken !== undefined);
}

function isNoSuchKey(error: unknown): boolean {
	return (error as { name?: string } | null)?.name === "NoSuchKey";
}
