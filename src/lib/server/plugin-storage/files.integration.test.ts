/**
 * A plugin's files (`ctx.storage`) against PostgreSQL and the local directory: the key links,
 * replacement and deletion retire the old file, and a key a plugin never wrote reads as absent.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { pluginFile } from "../db/schema/plugin-file.ts";
import { storedFile } from "../db/schema/stored-file.ts";
import { InvalidKeyError } from "../storage/errors.ts";
import { createLocalStorage } from "../storage/local.ts";
import type { Storage } from "../storage/types.ts";
import {
	deletePluginFile,
	getPluginFile,
	listPluginFiles,
	PLUGIN_FILE_MAX_BYTES,
	pluginFileKind,
	pluginFileStorage,
	putPluginFile,
	readPluginFile,
	type PluginFileDeps,
} from "./files.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 8);
afterAll(close);

const PLUGIN = "builtin:printer";
const OTHER = "builtin:people";
const encode = (text: string) => new TextEncoder().encode(text);
const text = (bytes: Uint8Array | undefined) =>
	bytes === undefined ? undefined : new TextDecoder().decode(bytes);

let root: string;
let storage: Storage;
let deps: PluginFileDeps;

beforeEach(async () => {
	await db.delete(pluginFile);
	await db.delete(storedFile);
	root = await mkdtemp(join(tmpdir(), "tingbok-plugin-files-"));
	const clock = new FakeClock(Temporal.Now.instant());
	storage = createLocalStorage({
		dir: root,
		linkKey: "plugin-files-test-key",
		clock: clock.now,
	});
	deps = {
		database: db,
		storage,
		pendingGraceSeconds: 3600,
		clock: clock.now,
	};
});

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("the plugin's files", () => {
	it("stores a file under its key and reads it back", async () => {
		await putPluginFile(deps, PLUGIN, "job/42.pdf", encode("%PDF-1"), {
			contentType: "Application/PDF; charset=binary",
		});
		expect(text(await getPluginFile(deps, PLUGIN, "job/42.pdf"))).toBe(
			"%PDF-1",
		);
		const [row] = await db
			.select({
				kind: storedFile.kind,
				mime: storedFile.mime,
				state: storedFile.state,
			})
			.from(storedFile);
		expect(row).toEqual({
			kind: pluginFileKind(PLUGIN),
			mime: "application/pdf",
			state: "committed",
		});
	});

	it("defaults the type to octet-stream", async () => {
		await putPluginFile(deps, PLUGIN, "raw", encode("x"));
		const [row] = await db.select({ mime: storedFile.mime }).from(storedFile);
		expect(row?.mime).toBe("application/octet-stream");
	});

	it("reads a key that was never written as absent, and keeps keys of different plugins apart", async () => {
		await putPluginFile(deps, PLUGIN, "same", encode("printer"));
		await putPluginFile(deps, OTHER, "same", encode("people"));
		expect(text(await getPluginFile(deps, PLUGIN, "same"))).toBe("printer");
		expect(text(await getPluginFile(deps, OTHER, "same"))).toBe("people");
		expect(await getPluginFile(deps, PLUGIN, "missing")).toBeUndefined();
	});

	it("replaces the file a key names and marks the old one for deletion", async () => {
		await putPluginFile(deps, PLUGIN, "doc", encode("first"));
		const [first] = await db
			.select({ id: storedFile.id, key: storedFile.storageKey })
			.from(storedFile);
		await putPluginFile(deps, PLUGIN, "doc", encode("second"));
		expect(text(await getPluginFile(deps, PLUGIN, "doc"))).toBe("second");
		const old = await db.query.storedFile.findFirst({
			where: { id: first!.id },
		});
		expect(old?.state).toBe("deleting");
		const links = await db.select().from(pluginFile);
		expect(links).toHaveLength(1);
	});

	it("deletes a key's file and marks it for deletion; a second delete is a no-op", async () => {
		await putPluginFile(deps, PLUGIN, "gone", encode("bye"));
		await deletePluginFile(deps, PLUGIN, "gone");
		expect(await getPluginFile(deps, PLUGIN, "gone")).toBeUndefined();
		const rows = await db.select({ state: storedFile.state }).from(storedFile);
		expect(rows.map((row) => row.state)).toEqual(["deleting"]);
		await expect(
			deletePluginFile(deps, PLUGIN, "gone"),
		).resolves.toBeUndefined();
	});

	it("reads a key whose file is no longer committed as absent", async () => {
		await putPluginFile(deps, PLUGIN, "pending", encode("x"));
		await db
			.update(storedFile)
			.set({ state: "deleting" })
			.where(eq(storedFile.kind, pluginFileKind(PLUGIN)));
		expect(await getPluginFile(deps, PLUGIN, "pending")).toBeUndefined();
	});

	it("reads a key whose object is gone as absent", async () => {
		await putPluginFile(deps, PLUGIN, "lost", encode("x"));
		const [row] = await db
			.select({ key: storedFile.storageKey })
			.from(storedFile);
		await storage.delete(row!.key);
		expect(await getPluginFile(deps, PLUGIN, "lost")).toBeUndefined();
	});

	it("fails a read the storage cannot serve, rather than reading the key as absent", async () => {
		await putPluginFile(deps, PLUGIN, "broken", encode("x"));
		const broken: PluginFileDeps = {
			...deps,
			storage: {
				...storage,
				get: async () => {
					throw new Error("disk on fire");
				},
			},
		};
		await expect(getPluginFile(broken, PLUGIN, "broken")).rejects.toThrow(
			"disk on fire",
		);
	});

	it("reads a file as a stream with its size and type", async () => {
		await putPluginFile(deps, PLUGIN, "a/report.txt", encode("content"), {
			contentType: "text/plain; charset=utf-8",
		});
		const { body, ...info } = (await readPluginFile(
			deps,
			PLUGIN,
			"a/report.txt",
		))!;
		expect(info).toEqual({
			key: "a/report.txt",
			size: 7,
			contentType: "text/plain",
		});
		expect(await new Response(body).text()).toBe("content");
		expect(await readPluginFile(deps, PLUGIN, "a/none")).toBeUndefined();
		expect(await readPluginFile(deps, OTHER, "a/report.txt")).toBeUndefined();
		await expect(readPluginFile(deps, PLUGIN, "")).rejects.toBeInstanceOf(
			InvalidKeyError,
		);
	});

	it("lists the plugin's own files page by page, by what their keys start with", async () => {
		for (const key of ["b/2", "a/1", "b/1", "b_/3", "b%/4", "b\\5"]) {
			await putPluginFile(deps, PLUGIN, key, encode(key));
		}
		await putPluginFile(deps, OTHER, "b/9", encode("theirs"));
		const keys = async (options?: Parameters<typeof listPluginFiles>[2]) =>
			(await listPluginFiles(deps, PLUGIN, options)).map(({ key }) => key);
		const all = await keys();
		expect([...all].sort()).toEqual(
			["a/1", "b%/4", "b/1", "b/2", "b\\5", "b_/3"].sort(),
		);
		expect(await keys({ prefix: "b/" })).toEqual(["b/1", "b/2"]);
		// What a pattern would read as a wildcard or an escape is only itself.
		expect(await keys({ prefix: "b_" })).toEqual(["b_/3"]);
		expect(await keys({ prefix: "b%" })).toEqual(["b%/4"]);
		expect(await keys({ prefix: "b\\" })).toEqual(["b\\5"]);
		const first = await keys({ limit: 4 });
		expect(first).toEqual(all.slice(0, 4));
		expect(await keys({ limit: 4, after: first.at(-1) })).toEqual(all.slice(4));
	});

	it("leaves a file that is no longer committed out of the list", async () => {
		await putPluginFile(deps, PLUGIN, "gone", encode("x"));
		await db.update(storedFile).set({ state: "deleting" });
		expect(await listPluginFiles(deps, PLUGIN)).toEqual([]);
	});

	it.each([0, 1001, 1.5])("refuses to list %s files", async (limit) => {
		await expect(listPluginFiles(deps, PLUGIN, { limit })).rejects.toThrow(
			"1 to 1000",
		);
	});

	it("rejects keys that are empty, too long, or contain control characters", async () => {
		for (const key of ["", "x".repeat(513), "a\nb", "a\u007fb"]) {
			await expect(
				putPluginFile(deps, PLUGIN, key, encode("x")),
			).rejects.toBeInstanceOf(InvalidKeyError);
			await expect(getPluginFile(deps, PLUGIN, key)).rejects.toBeInstanceOf(
				InvalidKeyError,
			);
			await expect(deletePluginFile(deps, PLUGIN, key)).rejects.toBeInstanceOf(
				InvalidKeyError,
			);
		}
	});

	it("refuses a file above the size limit before anything is written", async () => {
		const tooLarge = new Uint8Array(PLUGIN_FILE_MAX_BYTES + 1);
		await expect(
			putPluginFile(deps, PLUGIN, "big", tooLarge),
		).rejects.toBeInstanceOf(InvalidKeyError);
		expect(await db.select().from(storedFile)).toHaveLength(0);
	});

	it("keeps exactly one file for a key when two writers race", async () => {
		await Promise.all([
			putPluginFile(deps, PLUGIN, "race", encode("a")),
			putPluginFile(deps, PLUGIN, "race", encode("b")),
		]);
		const links = await db.select().from(pluginFile);
		expect(links).toHaveLength(1);
		const states = await db
			.select({ state: storedFile.state })
			.from(storedFile);
		const committed = states.filter((row) => row.state === "committed");
		const deleting = states.filter((row) => row.state === "deleting");
		expect(committed).toHaveLength(1);
		expect(deleting).toHaveLength(1);
	});

	it("is the plugin's storage: each call reads the instance's services", async () => {
		const handle = pluginFileStorage(PLUGIN, () => deps);
		await handle.put("wrapped", encode("through the wrapper"), {
			contentType: "text/plain",
		});
		expect(text(await handle.get("wrapped"))).toBe("through the wrapper");
		const file = (await handle.read("wrapped"))!;
		expect(await new Response(file.body).text()).toBe("through the wrapper");
		expect(await handle.list()).toEqual([
			{ key: "wrapped", size: 19, contentType: "text/plain" },
		]);
		await handle.delete("wrapped");
		expect(await handle.get("wrapped")).toBeUndefined();
	});
});
