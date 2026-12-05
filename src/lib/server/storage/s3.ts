/**
 * The S3 adapter (SPEC §10.3, ADR 0026): objects in one bucket of an S3 or S3-compatible server,
 * through the AWS SDK for JavaScript v3. A PUT is atomic on the server, so `put` writes the final
 * key directly. Signed links are presigned GET URLs.
 */
import { Readable } from "node:stream";
import {
	DeleteObjectCommand,
	GetObjectCommand,
	ListObjectsV2Command,
	PutObjectCommand,
	S3Client,
} from "@aws-sdk/client-s3";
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
