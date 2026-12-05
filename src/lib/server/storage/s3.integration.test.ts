/**
 * The S3 adapter against an S3 server in a container: the adapter contract (shared with the local
 * directory) and the expiry of a presigned link. The image is `adobe/s3mock`, pinned by digest,
 * because the MinIO image cannot be pulled (docs/decisions.md). The mock does not check request
 * signatures, so it proves the object operations, not the signing.
 */
import { randomBytes } from "node:crypto";
import { request } from "node:http";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GenericContainer, type StartedTestContainer } from "testcontainers";
import { storageContract } from "../../../../tests/helpers/storage-contract.ts";
import { createS3Storage } from "./s3.ts";

const IMAGE =
	"adobe/s3mock@sha256:ab01a6946750f451ca215a47e91030695b260e4003b8a5a6201d25029b8fca92";
const PORT = 9090;

let container: StartedTestContainer;
let endpoint: string;

const credentials = {
	accessKeyId: "tingbok-test",
	secretAccessKey: "tingbok-test-secret",
};

function client(): S3Client {
	return new S3Client({
		endpoint,
		region: "us-east-1",
		forcePathStyle: true,
		credentials,
		requestChecksumCalculation: "WHEN_REQUIRED",
		responseChecksumValidation: "WHEN_REQUIRED",
	});
}

/** GETs a URL and resolves with its status and body (the link is served by the mock). */
function getUrl(url: string): Promise<{ status: number; body: Buffer }> {
	return new Promise((resolve, reject) => {
		const req = request(url, (res) => {
			const chunks: Buffer[] = [];
			res.on("data", (chunk: Buffer) => chunks.push(chunk));
			res.on("end", () =>
				resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }),
			);
		});
		req.on("error", reject);
		req.end();
	});
}

beforeAll(async () => {
	container = await new GenericContainer(IMAGE).withExposedPorts(PORT).start();
	endpoint = `http://${container.getHost()}:${container.getMappedPort(PORT)}`;
}, 180_000);

afterAll(async () => {
	await container?.stop();
});

/** A new bucket for each test, so every test starts with no objects. */
async function freshBucket(): Promise<string> {
	const bucket = `tingbok-${randomBytes(6).toString("hex")}`;
	await client().send(new CreateBucketCommand({ Bucket: bucket }));
	return bucket;
}

storageContract("S3 (s3mock)", async () => {
	const bucket = await freshBucket();
	const storage = createS3Storage({
		endpoint,
		region: "us-east-1",
		bucket,
		accessKeyId: credentials.accessKeyId,
		secretAccessKey: credentials.secretAccessKey,
		forcePathStyle: true,
	});
	return {
		storage,
		async openLink(link) {
			const { status, body } = await getUrl(link);
			if (status !== 200) throw new Error(`The link answered ${status}`);
			return body;
		},
		async cleanup() {},
	};
});

describe("S3 presigned links", () => {
	it("presigns with the requested lifetime and the bucket and key", async () => {
		const bucket = await freshBucket();
		const storage = createS3Storage({
			endpoint,
			region: "us-east-1",
			bucket,
			accessKeyId: credentials.accessKeyId,
			secretAccessKey: credentials.secretAccessKey,
			forcePathStyle: true,
		});
		const link = new URL(
			await storage.signedLink("files/presigned", { expiresInSeconds: 120 }),
		);
		expect(link.searchParams.get("X-Amz-Expires")).toBe("120");
		expect(link.pathname).toBe(`/${bucket}/files/presigned`);
	});
});
