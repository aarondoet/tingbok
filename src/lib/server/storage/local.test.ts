import type { PathLike } from "node:fs";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { storageContract } from "../../../../tests/helpers/storage-contract.ts";
import {
	InvalidKeyError,
	InvalidLinkError,
	StorageNotFoundError,
} from "./errors.ts";
import { createLocalStorage, LOCAL_LINK_PATH } from "./local.ts";
import { verifyLocalLink } from "./links.ts";

const LINK_KEY = "local-test-link-key";
const clock = new FakeClock("2026-06-01T12:00:00Z");

/**
 * Runs before every `stat` of the module, so a test can change the disk between the listing and
 * the stat of an object (a cleanup job removing it, or a failing disk). Unset, `stat` is unchanged.
 */
let beforeStat: ((path: string) => Promise<void>) | undefined;
vi.mock("node:fs/promises", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:fs/promises")>();
	return {
		...actual,
		stat: async (path: PathLike) => {
			await beforeStat?.(String(path));
			return actual.stat(path);
		},
	};
});

async function drain(body: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
	const chunks: Uint8Array[] = [];
	for await (const chunk of body) chunks.push(chunk);
	return Buffer.concat(chunks);
}

async function collectKeys(
	iterable: AsyncIterable<{ key: string; lastModified: Temporal.Instant }>,
): Promise<string[]> {
	const keys: string[] = [];
	for await (const object of iterable) keys.push(object.key);
	return keys;
}

/** The contract every adapter passes (ADR 0026), run against a temporary directory. */
storageContract("local directory", async () => {
	const root = await mkdtemp(join(tmpdir(), "tingbok-contract-"));
	const storage = createLocalStorage({
		dir: root,
		linkKey: LINK_KEY,
		clock: clock.now,
	});
	return {
		storage,
		async openLink(link) {
			const key = verifyLocalLink(
				link.slice(LOCAL_LINK_PATH.length),
				clock.now(),
				LINK_KEY,
			);
			return drain((await storage.get(key)).body);
		},
		async cleanup() {
			await rm(root, { recursive: true, force: true });
		},
	};
});

describe("createLocalStorage", () => {
	let root: string;
	let storage: ReturnType<typeof createLocalStorage>;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "tingbok-local-"));
		storage = createLocalStorage({
			dir: root,
			linkKey: LINK_KEY,
			clock: clock.now,
		});
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it("puts an object at the final path and leaves no temporary file behind", async () => {
		await storage.put("files/one", new TextEncoder().encode("hello"), {
			mime: "text/plain",
		});
		expect(await collectKeys(storage.list())).toEqual(["files/one"]);
		expect(await readdir(join(root, ".tmp"))).toEqual([]);
	});

	it("removes the temporary file when a later step of the write fails", async () => {
		// A file where a directory of the final path should be: the rename cannot happen.
		await storage.put("files/blocked", new Uint8Array([1]), {
			mime: "text/plain",
		});
		await expect(
			storage.put("files/blocked/child", new Uint8Array([2]), {
				mime: "text/plain",
			}),
		).rejects.toThrow();
		expect(await readdir(join(root, ".tmp"))).toEqual([]);
	});

	it("fails the write when the temporary directory cannot be created", async () => {
		await writeFile(join(root, ".tmp"), "not a directory");
		await expect(
			storage.put("files/none", new Uint8Array([1]), { mime: "text/plain" }),
		).rejects.toThrow();
		await expect(stat(join(root, "files", "none"))).rejects.toThrow();
	});

	it("gives the last-modified instant of each object", async () => {
		await storage.put("files/dated", new Uint8Array([1]), {
			mime: "text/plain",
		});
		const found = [];
		for await (const object of storage.list()) found.push(object);
		const age = Math.abs(
			found[0]!.lastModified.epochMilliseconds -
				Temporal.Now.instant().epochMilliseconds,
		);
		expect(found[0]!.lastModified).toBeInstanceOf(Temporal.Instant);
		expect(age).toBeLessThan(60_000);
	});

	it("lists nothing when the root directory does not exist yet", async () => {
		const absent = createLocalStorage({
			dir: join(root, "absent"),
			linkKey: LINK_KEY,
			clock: clock.now,
		});
		expect(await collectKeys(absent.list())).toEqual([]);
	});

	it("reports an error that is not a missing directory when listing", async () => {
		await writeFile(join(root, "plain-file"), "x");
		const blocked = createLocalStorage({
			dir: join(root, "plain-file"),
			linkKey: LINK_KEY,
			clock: clock.now,
		});
		await expect(collectKeys(blocked.list())).rejects.toThrow();
	});

	it("skips an object that is removed between the listing and its stat", async () => {
		await storage.put("files/gone", new Uint8Array([1]), {
			mime: "text/plain",
		});
		await storage.put("files/kept", new Uint8Array([2]), {
			mime: "text/plain",
		});
		beforeStat = async (path) => {
			if (path.endsWith(join("files", "gone"))) await rm(path);
		};
		try {
			expect(await collectKeys(storage.list())).toEqual(["files/kept"]);
		} finally {
			beforeStat = undefined;
		}
	});

	it("reports an error other than a removed object when reading an object's metadata", async () => {
		await storage.put("files/denied", new Uint8Array([1]), {
			mime: "text/plain",
		});
		beforeStat = async () => {
			throw Object.assign(new Error("permission denied"), { code: "EACCES" });
		};
		try {
			await expect(collectKeys(storage.list())).rejects.toThrow(
				"permission denied",
			);
		} finally {
			beforeStat = undefined;
		}
	});

	it("reports the size of an object", async () => {
		await storage.put("files/four", new Uint8Array(7), { mime: "text/plain" });
		expect((await storage.get("files/four")).size).toBe(7);
	});

	it("reports an error that is not a missing object when reading", async () => {
		await writeFile(join(root, "plain-file"), "x");
		// A path below a file is neither a missing object nor a readable one.
		await expect(storage.get("plain-file/child")).rejects.toThrow();
		await expect(storage.get("plain-file/child")).rejects.not.toBeInstanceOf(
			StorageNotFoundError,
		);
	});

	it("signs a link that the verifier accepts until it expires", async () => {
		const link = await storage.signedLink("files/eight", {
			expiresInSeconds: 60,
		});
		expect(link.startsWith(LOCAL_LINK_PATH)).toBe(true);
		const token = link.slice(LOCAL_LINK_PATH.length);
		expect(verifyLocalLink(token, clock.now(), LINK_KEY)).toBe("files/eight");
		const later = clock.now().add({ seconds: 61 });
		expect(() => verifyLocalLink(token, later, LINK_KEY)).toThrow(
			InvalidLinkError,
		);
	});

	it("keeps the objects of other keys when a hostile key is refused", async () => {
		await storage.put("files/keep", new Uint8Array([9]), {
			mime: "text/plain",
		});
		await expect(storage.delete("files/../files/keep")).rejects.toBeInstanceOf(
			InvalidKeyError,
		);
		expect((await storage.get("files/keep")).size).toBe(1);
	});

	it("never writes outside the root", async () => {
		await expect(
			storage.put("../escape", new Uint8Array([1]), { mime: "text/plain" }),
		).rejects.toBeInstanceOf(InvalidKeyError);
		await expect(stat(join(root, "..", "escape"))).rejects.toThrow();
	});
});
