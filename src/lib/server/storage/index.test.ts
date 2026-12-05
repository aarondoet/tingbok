import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Secret } from "../config/secret.ts";
import type { Config, StorageConfig } from "../config.ts";
import { createStorage, startStorage, storage, stopStorage } from "./index.ts";

const LINK_KEY = new Secret("index-test-link-key");

function localConfig(dir: string): StorageConfig {
	return {
		backend: { kind: "local", dir },
		linkKey: LINK_KEY,
		pendingGraceSeconds: 3600,
		orphanGraceSeconds: 86_400,
	};
}

const s3Config: StorageConfig = {
	backend: {
		kind: "s3",
		endpoint: "http://s3.internal:9000",
		region: "eu-central-1",
		bucket: "tingbok",
		accessKeyId: "access",
		secretAccessKey: new Secret("secret"),
		forcePathStyle: true,
	},
	linkKey: LINK_KEY,
	pendingGraceSeconds: 3600,
	orphanGraceSeconds: 86_400,
};

describe("createStorage", () => {
	let root: string;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "tingbok-index-"));
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
		stopStorage();
	});

	it("creates the local adapter for the local backend", async () => {
		const adapter = createStorage(localConfig(root));
		await adapter.put("files/made", new Uint8Array([1]), {
			mime: "text/plain",
		});
		expect((await adapter.get("files/made")).size).toBe(1);
	});

	it("creates the S3 adapter for the S3 backend", async () => {
		const adapter = createStorage(s3Config);
		expect(typeof adapter.put).toBe("function");
		await expect(
			adapter.signedLink("files/x", { expiresInSeconds: 60 }),
		).resolves.toContain("X-Amz-Expires=60");
	});

	it("uses the system clock by default for the local adapter's links", async () => {
		const adapter = createStorage(localConfig(root));
		const link = await adapter.signedLink("files/x", { expiresInSeconds: 60 });
		expect(link.startsWith("/storage/v1.")).toBe(true);
	});
});

describe("startStorage and storage()", () => {
	let root: string;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "tingbok-start-"));
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
		stopStorage();
	});

	it("refuses to be used before it starts", () => {
		expect(() => storage()).toThrow("Storage was used before startStorage()");
	});

	it("creates the local directory and makes the client available", async () => {
		const dir = join(root, "nested", "files");
		const exit = vi.fn() as unknown as (code: number) => never;
		await startStorage({ storage: localConfig(dir) } as unknown as Config, {
			exit,
			log: { fatal: vi.fn() },
		});
		expect((await stat(dir)).isDirectory()).toBe(true);
		expect(exit).not.toHaveBeenCalled();
		await expect(storage().get("files/none")).rejects.toThrow();
	});

	it("starts the S3 backend without touching a local directory", async () => {
		const exit = vi.fn() as unknown as (code: number) => never;
		await startStorage({ storage: s3Config } as unknown as Config, {
			exit,
			log: { fatal: vi.fn() },
		});
		expect(exit).not.toHaveBeenCalled();
		expect(typeof storage().signedLink).toBe("function");
	});

	it("logs why and exits when the local directory cannot be created", async () => {
		// A file where the directory should be: creating it fails.
		const blocker = join(root, "blocker");
		await writeFile(blocker, "x");
		const fatal = vi.fn();
		const exit = vi.fn((code: number) => {
			throw new Error(`exit ${code}`);
		}) as unknown as (code: number) => never;
		await expect(
			startStorage(
				{ storage: localConfig(join(blocker, "files")) } as unknown as Config,
				{ exit, log: { fatal } },
			),
		).rejects.toThrow("exit 1");
		expect(fatal).toHaveBeenCalledWith(
			{ err: expect.anything() },
			expect.stringContaining("STORAGE_LOCAL_DIR"),
		);
	});
});
