/**
 * The adapter contract of stored files (ADR 0026). Every adapter runs this suite:
 * the local directory in the unit layer, S3 in the integration layer. Adapters differ in how a
 * signed link is opened, so each one brings its own `openLink`.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	InvalidKeyError,
	StorageNotFoundError,
} from "../../src/lib/server/storage/errors.ts";
import type { Storage } from "../../src/lib/server/storage/types.ts";

export type ContractContext = {
	storage: Storage;
	/** Opens a link from `signedLink` and returns the object's bytes. */
	openLink(link: string): Promise<Uint8Array>;
	/** Removes whatever the context created. */
	cleanup(): Promise<void>;
};

const BYTES = Uint8Array.from({ length: 256 }, (_, index) => index);

async function drain(
	stream: AsyncIterable<Uint8Array> | NodeJS.ReadableStream,
): Promise<Uint8Array> {
	const chunks: Uint8Array[] = [];
	for await (const chunk of stream as AsyncIterable<Uint8Array>) {
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

export function storageContract(
	name: string,
	create: () => Promise<ContractContext>,
): void {
	describe(`storage contract: ${name}`, () => {
		let context: ContractContext;
		let storage: Storage;

		beforeEach(async () => {
			context = await create();
			storage = context.storage;
		});

		afterEach(async () => {
			await context.cleanup();
		});

		it("returns the bytes and the size that were written", async () => {
			await storage.put("files/round-trip", BYTES, { mime: "application/pdf" });
			const { body, size } = await storage.get("files/round-trip");
			expect(size).toBe(BYTES.byteLength);
			expect(Buffer.from(await drain(body))).toEqual(Buffer.from(BYTES));
		});

		it("stores an empty object", async () => {
			await storage.put("files/empty", new Uint8Array(0), {
				mime: "text/plain",
			});
			const { body, size } = await storage.get("files/empty");
			expect(size).toBe(0);
			expect((await drain(body)).byteLength).toBe(0);
		});

		it("stores a larger object intact", async () => {
			const large = new Uint8Array(1024 * 1024).fill(7);
			await storage.put("files/large", large, { mime: "application/zip" });
			const { body, size } = await storage.get("files/large");
			expect(size).toBe(large.byteLength);
			expect((await drain(body)).byteLength).toBe(large.byteLength);
		});

		it("stores a file of the disk intact, whether it is empty, small or larger than one part", async () => {
			const directory = await mkdtemp(join(tmpdir(), "tingbok-put-file-"));
			try {
				for (const size of [0, 5, 17 * 1024 * 1024]) {
					const path = join(directory, `file-${size}`);
					await writeFile(path, new Uint8Array(size).fill(9));
					await storage.putFile(`files/from-disk-${size}`, path, {
						mime: "application/zip",
					});
					const stored = await storage.get(`files/from-disk-${size}`);
					expect(stored.size).toBe(size);
					const bytes = await drain(stored.body);
					expect(bytes.byteLength).toBe(size);
					expect(bytes.every((byte) => byte === 9)).toBe(true);
				}
			} finally {
				await rm(directory, { recursive: true, force: true });
			}
		});

		it("stores nothing when the file of the disk is missing", async () => {
			await expect(
				storage.putFile("files/no-source", join(tmpdir(), "no-such-file"), {
					mime: "application/zip",
				}),
			).rejects.toThrow("ENOENT");
			await expect(storage.get("files/no-source")).rejects.toBeInstanceOf(
				StorageNotFoundError,
			);
		});

		it("replaces the object under a key that is written again", async () => {
			await storage.put("files/replace", new TextEncoder().encode("first"), {
				mime: "text/plain",
			});
			await storage.put("files/replace", new TextEncoder().encode("second!"), {
				mime: "text/plain",
			});
			const { body } = await storage.get("files/replace");
			expect(new TextDecoder().decode(await drain(body))).toBe("second!");
		});

		it("reports a missing object as not found", async () => {
			await expect(storage.get("files/nothing-here")).rejects.toBeInstanceOf(
				StorageNotFoundError,
			);
		});

		it("removes an object and tolerates removing it twice", async () => {
			await storage.put("files/gone", BYTES, { mime: "text/plain" });
			await storage.delete("files/gone");
			await expect(storage.get("files/gone")).rejects.toBeInstanceOf(
				StorageNotFoundError,
			);
			await expect(storage.delete("files/gone")).resolves.toBeUndefined();
		});

		it("lists every object with its key and last-modified instant", async () => {
			await storage.put("files/listed-a", BYTES, { mime: "text/plain" });
			await storage.put("files/nested/listed-b", BYTES, { mime: "text/plain" });
			const found = [];
			for await (const object of storage.list()) found.push(object);
			const keys = found.map((object) => object.key).sort();
			expect(keys).toEqual(
				expect.arrayContaining(["files/listed-a", "files/nested/listed-b"]),
			);
			for (const object of found) {
				expect(object.lastModified.epochMilliseconds).toBeGreaterThan(0);
			}
		});

		it("stops listing an object once it is removed", async () => {
			await storage.put("files/unlisted", BYTES, { mime: "text/plain" });
			await storage.delete("files/unlisted");
			const keys: string[] = [];
			for await (const object of storage.list()) keys.push(object.key);
			expect(keys).not.toContain("files/unlisted");
		});

		it("opens a signed link to the object", async () => {
			await storage.put("files/linked", BYTES, { mime: "text/plain" });
			const link = await storage.signedLink("files/linked", {
				expiresInSeconds: 300,
			});
			expect(Buffer.from(await context.openLink(link))).toEqual(
				Buffer.from(BYTES),
			);
		});

		it.each([
			["an empty key", ""],
			["an absolute key", "/etc/passwd"],
			["a parent segment", "files/../../secret"],
			["a current segment", "files/./x"],
			["an empty segment", "files//x"],
			["a backslash", "files\\x"],
			["a NUL byte", "files/x\u0000"],
			["a key that is too long", "files/" + "x".repeat(600)],
		])("refuses %s for every operation", async (_label, key) => {
			await expect(
				storage.put(key, BYTES, { mime: "text/plain" }),
			).rejects.toBeInstanceOf(InvalidKeyError);
			await expect(
				storage.putFile(key, "/dev/null", { mime: "text/plain" }),
			).rejects.toBeInstanceOf(InvalidKeyError);
			await expect(storage.get(key)).rejects.toBeInstanceOf(InvalidKeyError);
			await expect(storage.delete(key)).rejects.toBeInstanceOf(InvalidKeyError);
			await expect(
				storage.signedLink(key, { expiresInSeconds: 60 }),
			).rejects.toBeInstanceOf(InvalidKeyError);
		});
	});
}
