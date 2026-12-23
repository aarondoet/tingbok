/**
 * The S3 adapter against a fake SDK client, for the responses a real server seldom sends (no body,
 * missing fields, a truncated listing). The contract suite (s3.integration.test.ts) runs the normal
 * paths against an S3 server.
 */
import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	InvalidKeyError,
	StorageError,
	StorageNotFoundError,
} from "./errors.ts";

const fake = vi.hoisted(() => ({
	config: undefined as Record<string, unknown> | undefined,
	commands: [] as { name: string; input: Record<string, unknown> }[],
	/** Answers a command; the tests replace it. */
	respond: (command: { name: string }): unknown => {
		void command;
		return undefined;
	},
	presigned: vi.fn(
		async () => "https://signed.example/object?X-Amz-Expires=300",
	),
}));

vi.mock("@aws-sdk/client-s3", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@aws-sdk/client-s3")>();
	class FakeS3Client {
		constructor(config: Record<string, unknown>) {
			fake.config = config;
		}
		async send(command: {
			constructor: { name: string };
			input: Record<string, unknown>;
		}) {
			const record = { name: command.constructor.name, input: command.input };
			fake.commands.push(record);
			return fake.respond(record);
		}
	}
	return { ...actual, S3Client: FakeS3Client };
});

vi.mock("@aws-sdk/s3-request-presigner", () => ({
	getSignedUrl: fake.presigned,
}));

import { dateFromInstant } from "#lib/time/interop.ts";
import { Temporal } from "#lib/time/temporal.ts";
const { createS3Storage, partSizeOf } = await import("./s3.ts");

const options = {
	endpoint: "http://s3.internal:9000",
	region: "eu-central-1",
	bucket: "tingbok",
	accessKeyId: "access",
	secretAccessKey: "secret",
	forcePathStyle: true,
};

function s3NotFound(): Error {
	return Object.assign(new Error("no such key"), { name: "NoSuchKey" });
}

beforeEach(() => {
	fake.commands = [];
	fake.respond = () => undefined;
	fake.presigned.mockClear();
});

describe("createS3Storage", () => {
	it("passes the endpoint, region, credentials and checksum settings to the client", () => {
		createS3Storage(options);
		expect(fake.config).toMatchObject({
			endpoint: "http://s3.internal:9000",
			region: "eu-central-1",
			forcePathStyle: true,
			credentials: { accessKeyId: "access", secretAccessKey: "secret" },
			requestChecksumCalculation: "WHEN_REQUIRED",
			responseChecksumValidation: "WHEN_REQUIRED",
		});
	});

	it("leaves the endpoint to the SDK when none is configured (AWS)", () => {
		createS3Storage({ ...options, endpoint: undefined, forcePathStyle: false });
		expect(fake.config).not.toHaveProperty("endpoint");
	});

	it("writes an object with its length and content type", async () => {
		const storage = createS3Storage(options);
		await storage.put("files/a", new Uint8Array([1, 2, 3]), {
			mime: "application/pdf",
		});
		expect(fake.commands).toEqual([
			{
				name: "PutObjectCommand",
				input: {
					Bucket: "tingbok",
					Key: "files/a",
					Body: expect.any(Uint8Array),
					ContentLength: 3,
					ContentType: "application/pdf",
				},
			},
		]);
	});

	it("grows the parts of an upload with the file, so there are never more than S3 allows", () => {
		expect(partSizeOf(1)).toBe(16 * 1024 * 1024);
		const terabytes = 5 * 1024 ** 4;
		expect(terabytes / partSizeOf(terabytes)).toBeLessThanOrEqual(10_000);
	});

	it("reads an object as a stream with its length", async () => {
		const storage = createS3Storage(options);
		fake.respond = () => ({
			Body: Readable.from([Buffer.from("abc")]),
			ContentLength: 3,
		});
		const { body, size } = await storage.get("files/b");
		expect(size).toBe(3);
		expect(body).toBeInstanceOf(Readable);
	});

	it("reports a missing object as not found", async () => {
		const storage = createS3Storage(options);
		fake.respond = () => {
			throw s3NotFound();
		};
		await expect(storage.get("files/c")).rejects.toBeInstanceOf(
			StorageNotFoundError,
		);
	});

	it("rethrows a read error that is not a missing object", async () => {
		const storage = createS3Storage(options);
		fake.respond = () => {
			throw new Error("network down");
		};
		await expect(storage.get("files/d")).rejects.toThrow("network down");
	});

	it("fails when the server returns no body", async () => {
		const storage = createS3Storage(options);
		fake.respond = () => ({ Body: undefined, ContentLength: 3 });
		await expect(storage.get("files/e")).rejects.toBeInstanceOf(StorageError);
	});

	it("fails when the server omits the length", async () => {
		const storage = createS3Storage(options);
		fake.respond = () => ({ Body: Readable.from([]) });
		await expect(storage.get("files/f")).rejects.toBeInstanceOf(StorageError);
	});

	it("deletes an object", async () => {
		const storage = createS3Storage(options);
		await storage.delete("files/g");
		expect(fake.commands).toEqual([
			{
				name: "DeleteObjectCommand",
				input: { Bucket: "tingbok", Key: "files/g" },
			},
		]);
	});

	it("lists every page and skips items without a key or a date", async () => {
		const storage = createS3Storage(options);
		const pages = [
			{
				IsTruncated: true,
				NextContinuationToken: "token-2",
				Contents: [
					{
						Key: "files/one",
						LastModified: dateFromInstant(
							Temporal.Instant.from("2026-06-01T00:00:00Z"),
						),
					},
					{
						LastModified: dateFromInstant(
							Temporal.Instant.from("2026-06-01T00:00:00Z"),
						),
					},
					{ Key: "files/no-date" },
				],
			},
			{
				IsTruncated: false,
				Contents: [
					{
						Key: "files/two",
						LastModified: dateFromInstant(
							Temporal.Instant.from("2026-06-02T00:00:00Z"),
						),
					},
				],
			},
		];
		fake.respond = () => pages.shift();
		const found = [];
		for await (const object of storage.list()) found.push(object.key);
		expect(found).toEqual(["files/one", "files/two"]);
		expect(
			fake.commands.map((command) => command.input.ContinuationToken),
		).toEqual([undefined, "token-2"]);
	});

	it("lists nothing from an empty page", async () => {
		const storage = createS3Storage(options);
		fake.respond = () => ({ IsTruncated: false });
		const found = [];
		for await (const object of storage.list()) found.push(object);
		expect(found).toEqual([]);
	});

	it("presigns a GET link that expires as asked", async () => {
		const storage = createS3Storage(options);
		const link = await storage.signedLink("files/h", { expiresInSeconds: 300 });
		expect(link).toBe("https://signed.example/object?X-Amz-Expires=300");
		expect(fake.presigned).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ input: { Bucket: "tingbok", Key: "files/h" } }),
			{ expiresIn: 300 },
		);
	});

	it.each([
		[
			"put",
			(storage: ReturnType<typeof createS3Storage>) =>
				storage.put("../x", new Uint8Array(), { mime: "text/plain" }),
		],
		[
			"get",
			(storage: ReturnType<typeof createS3Storage>) => storage.get("../x"),
		],
		[
			"delete",
			(storage: ReturnType<typeof createS3Storage>) => storage.delete("../x"),
		],
		[
			"signedLink",
			(storage: ReturnType<typeof createS3Storage>) =>
				storage.signedLink("../x", { expiresInSeconds: 60 }),
		],
	])(
		"refuses an invalid key for %s without calling the server",
		async (_op, call) => {
			const storage = createS3Storage(options);
			await expect(call(storage)).rejects.toBeInstanceOf(InvalidKeyError);
			expect(fake.commands).toEqual([]);
		},
	);
});
