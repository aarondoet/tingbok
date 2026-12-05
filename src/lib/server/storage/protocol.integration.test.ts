/**
 * The stored-file protocol against PostgreSQL and the local directory (ADR 0026): reservation,
 * upload, commit, deletion, and the cleanup routines. Each crash test stops the protocol after one
 * step (the process "dies" there), then runs the cleanup as a restarted instance would.
 */
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { instanceSetting } from "../db/schema/instance-setting.ts";
import { storedFile } from "../db/schema/stored-file.ts";
import { cleanupDeleting, cleanupOrphans, cleanupPending } from "./cleanup.ts";
import {
	StagedFileGoneError,
	StorageNotFoundError,
	UploadRejectedError,
} from "./errors.ts";
import { createLocalStorage } from "./local.ts";
import {
	DEFAULT_UPLOAD_POLICY,
	stageUpload,
	type UploadPolicy,
} from "./stage.ts";
import {
	commitStoredFile,
	markStoredFileDeleting,
	reserveStoredFile,
	type StagedFile,
	type StoredFileDeps,
} from "./stored-file.ts";
import type { Storage } from "./types.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 8);
afterAll(close);

const PDF = "application/pdf";
const PENDING_GRACE = 3600;
const ORPHAN_GRACE = 86_400;
const bytes = new TextEncoder().encode("minutes of the meeting");
const DAY = { hours: 24 } as const;

/** A fresh directory, storage and clock for each test; the clock starts at the real time (file mtimes). */
let root: string;
let clock: FakeClock;
let storage: Storage;
let deps: StoredFileDeps;

beforeEach(async () => {
	await db.delete(storedFile);
	root = await mkdtemp(join(tmpdir(), "tingbok-protocol-"));
	clock = new FakeClock(Temporal.Now.instant());
	storage = createLocalStorage({
		dir: root,
		linkKey: "protocol-test-key",
		clock: clock.now,
	});
	deps = {
		database: db,
		storage,
		pendingGraceSeconds: PENDING_GRACE,
		clock: clock.now,
	};
});

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

/** The name of the constraint that refused a write (Drizzle wraps the driver's error). */
async function refusedBy(write: Promise<unknown>): Promise<string> {
	try {
		await write;
	} catch (error) {
		const cause = (error as { cause?: { constraint_name?: string } }).cause;
		return cause?.constraint_name ?? "";
	}
	throw new Error("The write was not refused");
}

async function* once(body: Uint8Array): AsyncIterable<Uint8Array> {
	yield body;
}

async function rows() {
	return db.query.storedFile.findMany({ orderBy: { createdAt: "asc" } });
}

/** An object's key is in storage, or not. */
async function hasObject(key: string): Promise<boolean> {
	try {
		await storage.get(key);
		return true;
	} catch (error) {
		if (error instanceof StorageNotFoundError) return false;
		throw error;
	}
}

/**
 * The invariants of ADR 0026, checked after a crash and its cleanup: no committed row without its
 * object, and no object without a row except one still inside the orphan grace period.
 */
async function expectConsistent(): Promise<void> {
	const all = await rows();
	for (const row of all.filter((item) => item.state === "committed")) {
		expect(await hasObject(row.storageKey), row.storageKey).toBe(true);
	}
	const named = new Set(all.map((row) => row.storageKey));
	for await (const object of storage.list()) {
		if (named.has(object.key)) continue;
		const age = clock.now().since(object.lastModified);
		expect(
			Temporal.Duration.compare(age, { seconds: ORPHAN_GRACE }),
			`object ${object.key} is an orphan that is not yet old enough to remove`,
		).toBeLessThan(0);
	}
}

/** Steps 1 to 4, the normal path, in one call (the business change links the file). */
async function uploadAndLink(): Promise<StagedFile> {
	const staged = await stageUpload(deps, {
		kind: "attachment",
		declaredMime: PDF,
		body: once(bytes),
		policy: DEFAULT_UPLOAD_POLICY,
	});
	await db.transaction(async (tx) => {
		await commitStoredFile(tx, staged);
		await tx.insert(instanceSetting).values({
			key: `test.link.${staged.id}`,
			value: { file: staged.id },
		});
	});
	return staged;
}

describe("reservation (step 1)", () => {
	it("records a pending row for a new key, with the grace period as its deadline", async () => {
		const reserved = await reserveStoredFile(deps, {
			kind: "attachment",
			mime: PDF,
		});
		const [row] = await rows();
		expect(row).toMatchObject({
			id: reserved.id,
			storageKey: reserved.storageKey,
			state: "pending",
			mime: PDF,
			kind: "attachment",
			size: null,
			sha256: null,
		});
		expect(reserved.storageKey.startsWith("files/")).toBe(true);
		expect(
			row!.deleteAfter.epochMilliseconds - clock.now().epochMilliseconds,
		).toBe(PENDING_GRACE * 1000);
	});

	it("keeps the reserved object absent until the bytes are written", async () => {
		const reserved = await reserveStoredFile(deps, {
			kind: "export",
			mime: PDF,
		});
		expect(await hasObject(reserved.storageKey)).toBe(false);
	});
});

describe("upload (steps 1 and 2)", () => {
	it("writes the bytes and leaves the row pending until it is committed", async () => {
		const staged = await stageUpload(deps, {
			kind: "attachment",
			declaredMime: "Application/PDF; charset=binary",
			body: once(bytes),
			policy: DEFAULT_UPLOAD_POLICY,
		});
		expect(staged.mime).toBe(PDF);
		expect(staged.size).toBe(bytes.byteLength);
		expect(staged.sha256).toMatch(/^[0-9a-f]{64}$/);
		expect(await hasObject(staged.storageKey)).toBe(true);
		expect((await rows())[0]!.state).toBe("pending");
	});

	it("refuses a type the policy does not allow, before reserving anything", async () => {
		await expect(
			stageUpload(deps, {
				kind: "attachment",
				declaredMime: "application/x-msdownload",
				body: once(bytes),
				policy: DEFAULT_UPLOAD_POLICY,
			}),
		).rejects.toMatchObject({ reason: "type-not-allowed" });
		expect(await rows()).toEqual([]);
	});

	it("refuses an upload above the size limit, before reserving anything", async () => {
		const policy: UploadPolicy = { maxBytes: 10, mimeTypes: [PDF] };
		await expect(
			stageUpload(deps, {
				kind: "attachment",
				declaredMime: PDF,
				body: (async function* () {
					yield new Uint8Array(6);
					yield new Uint8Array(6);
				})(),
				policy,
			}),
		).rejects.toBeInstanceOf(UploadRejectedError);
		expect(await rows()).toEqual([]);
	});

	it("accepts an upload exactly at the size limit", async () => {
		const policy: UploadPolicy = { maxBytes: 12, mimeTypes: [PDF] };
		const staged = await stageUpload(deps, {
			kind: "attachment",
			declaredMime: PDF,
			body: (async function* () {
				yield new Uint8Array(6);
				yield new Uint8Array(6);
			})(),
			policy,
		});
		expect(staged.size).toBe(12);
	});

	it("abandons the reservation when the write fails", async () => {
		const failing: Storage = {
			...storage,
			put: async () => {
				throw new Error("disk full");
			},
		};
		await expect(
			stageUpload(
				{ ...deps, storage: failing },
				{
					kind: "attachment",
					declaredMime: PDF,
					body: once(bytes),
					policy: DEFAULT_UPLOAD_POLICY,
				},
			),
		).rejects.toThrow("disk full");
		const [row] = await rows();
		expect(row!.state).toBe("deleting");
	});

	it("keeps the abandoned reservation for cleanup when the abandon itself fails", async () => {
		const failing: Storage = {
			...storage,
			put: async () => {
				throw new Error("disk full");
			},
		};
		// Every database call works except the update that abandons the reservation.
		const flaky = Object.assign(Object.create(db) as typeof db, {
			update: () => {
				throw new Error("database gone");
			},
		});
		const broken = { ...deps, storage: failing, database: flaky };
		await expect(
			stageUpload(broken, {
				kind: "attachment",
				declaredMime: PDF,
				body: once(bytes),
				policy: DEFAULT_UPLOAD_POLICY,
			}),
		).rejects.toThrow("disk full");
		expect((await rows())[0]!.state).toBe("pending");
	});
});

describe("commit (step 4) and deletion", () => {
	it("links the file to a business change in the same transaction", async () => {
		const staged = await uploadAndLink();
		const [row] = await rows();
		expect(row).toMatchObject({
			state: "committed",
			size: bytes.byteLength,
			sha256: staged.sha256,
		});
		expect(await hasObject(staged.storageKey)).toBe(true);
	});

	it("rolls the commit back with the business change that failed", async () => {
		const staged = await stageUpload(deps, {
			kind: "attachment",
			declaredMime: PDF,
			body: once(bytes),
			policy: DEFAULT_UPLOAD_POLICY,
		});
		await expect(
			db.transaction(async (tx) => {
				await commitStoredFile(tx, staged);
				throw new Error("the business change failed");
			}),
		).rejects.toThrow("the business change failed");
		expect((await rows())[0]!.state).toBe("pending");
	});

	it("refuses to commit a reservation that was abandoned in the meantime", async () => {
		const staged = await stageUpload(deps, {
			kind: "attachment",
			declaredMime: PDF,
			body: once(bytes),
			policy: DEFAULT_UPLOAD_POLICY,
		});
		clock.advance({ hours: 2 });
		await cleanupPending(deps);
		await expect(
			db.transaction((tx) => commitStoredFile(tx, staged)),
		).rejects.toBeInstanceOf(StagedFileGoneError);
	});

	it("marks a committed file for deletion, and refuses a file that is not committed", async () => {
		const staged = await uploadAndLink();
		await db.transaction((tx) =>
			markStoredFileDeleting(tx, staged.id, clock.now()),
		);
		expect((await rows())[0]!.state).toBe("deleting");
		await expect(
			db.transaction((tx) =>
				markStoredFileDeleting(tx, staged.id, clock.now()),
			),
		).rejects.toThrow("is not committed");
	});

	it("runs the deletion: object removed, then row", async () => {
		const staged = await uploadAndLink();
		await db.transaction((tx) =>
			markStoredFileDeleting(tx, staged.id, clock.now()),
		);
		expect(await cleanupDeleting({ database: db, storage })).toBe(1);
		expect(await rows()).toEqual([]);
		expect(await hasObject(staged.storageKey)).toBe(false);
	});
});

describe("the database rejects an impossible row", () => {
	it("refuses a committed row without its size and digest", async () => {
		expect(
			await refusedBy(
				db.insert(storedFile).values({
					storageKey: "files/bad-committed",
					state: "committed",
					mime: PDF,
					kind: "attachment",
					deleteAfter: clock.now(),
				}),
			),
		).toBe("stored_file_committed_has_bytes");
	});

	it("refuses a digest that is not lower-case hex, a negative size, an unknown state, a bad kind and a bad key", async () => {
		const base = {
			storageKey: "files/x",
			mime: PDF,
			kind: "attachment",
			deleteAfter: clock.now(),
		};
		expect(
			await refusedBy(
				db
					.insert(storedFile)
					.values({ ...base, state: "pending", sha256: "ABC" }),
			),
		).toBe("stored_file_sha256");
		expect(
			await refusedBy(
				db.insert(storedFile).values({ ...base, state: "pending", size: -1 }),
			),
		).toBe("stored_file_size");
		expect(
			await refusedBy(
				db.insert(storedFile).values({ ...base, state: "archived" as never }),
			),
		).toBe("stored_file_state");
		expect(
			await refusedBy(
				db
					.insert(storedFile)
					.values({ ...base, state: "pending", kind: "Bad Kind" }),
			),
		).toBe("stored_file_kind");
		expect(
			await refusedBy(
				db
					.insert(storedFile)
					.values({ ...base, state: "pending", storageKey: "../x" }),
			),
		).toBe("stored_file_storage_key");
	});
});

describe("crashes between the steps", () => {
	it("dies after reserving, before writing: the pending row is removed after its grace period", async () => {
		await reserveStoredFile(deps, { kind: "attachment", mime: PDF });
		await expectConsistent();
		clock.advance({ hours: 2 });
		expect(await cleanupPending(deps)).toBe(1);
		expect(await rows()).toEqual([]);
		await expectConsistent();
	});

	it("dies after writing, before committing: the row and its object are removed after the grace period", async () => {
		const reserved = await reserveStoredFile(deps, {
			kind: "attachment",
			mime: PDF,
		});
		await storage.put(reserved.storageKey, bytes, { mime: PDF });
		clock.advance({ hours: 2 });
		await cleanupPending(deps);
		expect(await rows()).toEqual([]);
		expect(await hasObject(reserved.storageKey)).toBe(false);
		await expectConsistent();
	});

	it("dies after writing, before the grace period ends: nothing is removed yet", async () => {
		const reserved = await reserveStoredFile(deps, {
			kind: "attachment",
			mime: PDF,
		});
		await storage.put(reserved.storageKey, bytes, { mime: PDF });
		clock.advance({ minutes: 30 });
		expect(await cleanupPending(deps)).toBe(0);
		expect((await rows())[0]!.state).toBe("pending");
		expect(await hasObject(reserved.storageKey)).toBe(true);
	});

	it("dies after committing: the file stays and the cleanup changes nothing", async () => {
		const staged = await uploadAndLink();
		clock.advance({ hours: 48 });
		expect(await cleanupPending(deps)).toBe(0);
		expect(await cleanupDeleting({ database: db, storage })).toBe(0);
		expect(await hasObject(staged.storageKey)).toBe(true);
		await expectConsistent();
	});

	it("dies after marking for deletion, before removing the object: the cleanup finishes the deletion", async () => {
		const staged = await uploadAndLink();
		await db.transaction((tx) =>
			markStoredFileDeleting(tx, staged.id, clock.now()),
		);
		// The process dies here: nothing else ran.
		expect(await cleanupDeleting({ database: db, storage })).toBe(1);
		expect(await rows()).toEqual([]);
		expect(await hasObject(staged.storageKey)).toBe(false);
		await expectConsistent();
	});

	it("dies after removing the object, before removing the row: the cleanup removes the row", async () => {
		const staged = await uploadAndLink();
		await db.transaction((tx) =>
			markStoredFileDeleting(tx, staged.id, clock.now()),
		);
		await storage.delete(staged.storageKey);
		expect(await cleanupDeleting({ database: db, storage })).toBe(1);
		expect(await rows()).toEqual([]);
		await expectConsistent();
	});

	it("dies in the middle of a local write: the temporary file is removed by the orphan sweep after its grace period", async () => {
		await reserveStoredFile(deps, { kind: "attachment", mime: PDF });
		await mkdir(join(root, ".tmp"), { recursive: true });
		await writeFile(join(root, ".tmp", "left-over"), "partial");
		clock.advance({ minutes: 30 });
		expect(await cleanupOrphans({ ...deps, graceSeconds: ORPHAN_GRACE })).toBe(
			0,
		);
		clock.advance(DAY);
		expect(await cleanupOrphans({ ...deps, graceSeconds: ORPHAN_GRACE })).toBe(
			1,
		);
		expect(await readdir(join(root, ".tmp"))).toEqual([]);
	});

	it("keeps a late write whose row was abandoned until the orphan grace period ends", async () => {
		const reserved = await reserveStoredFile(deps, {
			kind: "attachment",
			mime: PDF,
		});
		clock.advance({ hours: 2 });
		await cleanupPending(deps);
		// The slow upload finishes after its row was removed.
		await storage.put(reserved.storageKey, bytes, { mime: PDF });
		expect(await cleanupOrphans({ ...deps, graceSeconds: ORPHAN_GRACE })).toBe(
			0,
		);
		clock.advance(DAY);
		expect(await cleanupOrphans({ ...deps, graceSeconds: ORPHAN_GRACE })).toBe(
			1,
		);
		expect(await hasObject(reserved.storageKey)).toBe(false);
	});
});

describe("the cleanup routines", () => {
	it("keeps an object that a row names, whatever its state", async () => {
		const committed = await uploadAndLink();
		const pending = await reserveStoredFile(deps, {
			kind: "attachment",
			mime: PDF,
		});
		await storage.put(pending.storageKey, bytes, { mime: PDF });
		clock.advance({ hours: 48 });
		expect(await cleanupOrphans({ ...deps, graceSeconds: ORPHAN_GRACE })).toBe(
			0,
		);
		expect(await hasObject(committed.storageKey)).toBe(true);
		expect(await hasObject(pending.storageKey)).toBe(true);
	});

	it("removes more pending rows and more orphans than one batch holds", async () => {
		const stale = clock.now().subtract({ seconds: 60 });
		await db.insert(storedFile).values(
			Array.from({ length: 105 }, (_, index) => ({
				storageKey: `files/stale-${index}`,
				mime: PDF,
				kind: "attachment",
				deleteAfter: stale,
			})),
		);
		clock.advance({ hours: 2 });
		expect(await cleanupPending(deps)).toBe(105);
		expect(await rows()).toEqual([]);

		for (let index = 0; index < 105; index += 1) {
			await storage.put(`files/bulk-${index}`, bytes, { mime: PDF });
		}
		clock.advance(DAY);
		expect(await cleanupOrphans({ ...deps, graceSeconds: ORPHAN_GRACE })).toBe(
			105,
		);
	});

	it("removes deleting rows in batches until none is left", async () => {
		for (let index = 0; index < 101; index += 1) {
			await db.insert(storedFile).values({
				storageKey: `files/gone-${index}`,
				state: "deleting",
				mime: PDF,
				kind: "attachment",
				deleteAfter: clock.now(),
			});
		}
		expect(await cleanupDeleting({ database: db, storage })).toBe(101);
		expect(await rows()).toEqual([]);
	});

	it("is repeatable: a second run after a complete run changes nothing", async () => {
		await uploadAndLink();
		clock.advance({ hours: 2 });
		await cleanupPending(deps);
		await cleanupOrphans({ ...deps, graceSeconds: ORPHAN_GRACE });
		expect(await cleanupPending(deps)).toBe(0);
		expect(await cleanupDeleting({ database: db, storage })).toBe(0);
		expect(await cleanupOrphans({ ...deps, graceSeconds: ORPHAN_GRACE })).toBe(
			0,
		);
	});

	it("gives the same result when two instances run the cleanup at once", async () => {
		const staleAt = clock.now().subtract({ seconds: 60 });
		await db.insert(storedFile).values(
			Array.from({ length: 30 }, (_, index) => ({
				storageKey: `files/race-${index}`,
				mime: PDF,
				kind: "attachment",
				deleteAfter: staleAt,
			})),
		);
		clock.advance({ hours: 2 });
		// A second connection stands in for the other instance.
		const other = connect(dbConnectionOptions(config.db), 2);
		try {
			const [first, second] = await Promise.all([
				cleanupPending({ ...deps, database: db }),
				cleanupPending({ ...deps, database: other.db }),
			]);
			// Each row is abandoned exactly once, by one of the two runs.
			expect(first + second).toBe(30);
		} finally {
			await other.close();
		}
		expect(await rows()).toEqual([]);
	});
});
