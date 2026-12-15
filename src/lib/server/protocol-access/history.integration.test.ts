import * as Y from "@y/y";
import { isHttpError } from "@sveltejs/kit";
import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { recordAttribution } from "../collab/attribution.ts";
import { createCollabStore } from "../collab/store.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { corePermissions } from "../permissions/core.ts";
import type { Policy } from "../permissions/policy.ts";
import { createPolicy } from "../permissions/policy.ts";
import { loadTypeAccess } from "../permissions/type-access.ts";
import type { Actor } from "../permissions/types.ts";
import type { ProtocolAccessDeps } from "./access.ts";
import { saveVersion } from "./document.ts";
import {
	agendaGuardOf,
	compareVersions,
	CURRENT,
	listVersions,
	nameVersion,
	readVersion,
	restoreVersion,
	saveAutoVersion,
	saveCurrentVersion,
} from "./history.ts";

useLocale("en");
const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 6);
afterAll(close);

// raw-sql: a meeting type with its access lists, written as an admin would.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BM') RETURNING id`;
const typeId = type!.id as string;
await database.sql`
	INSERT INTO meeting_type_access (type_id, level, group_name) VALUES
		(${typeId}, 'public', 'member'),
		(${typeId}, 'internal', 'board'),
		(${typeId}, 'editorial', 'recorder')`;

const policy = createPolicy({
	registry: buildRegistry([corePermissions]),
	types: await loadTypeAccess(db),
	adminGroup: "admin",
});
const deps: ProtocolAccessDeps = {
	database: db,
	loadPolicy: async () => policy,
	groups: { current: async () => ({ kind: "groups", groups: new Set() }) },
};
const actorWith = (...groups: string[]): Actor => ({
	kind: "user",
	id: "someone",
	groups: new Set(groups),
});
const board = actorWith("member", "board");
const member = actorWith("member");
const MISSING = "00000000-0000-4000-8000-000000000000";

const published: unknown[] = [];
const store = createCollabStore({
	database: db,
	bus: {
		publish: async (_tx: unknown, _topic: string, message: string) =>
			void published.push(message),
	} as never,
	jobs: { enqueue: async () => null } as never,
	recordAttribution,
});

async function newUser(name: string): Promise<string> {
	// raw-sql: one user; versions and updates reference a real row.
	const [row] = await database.sql`
		INSERT INTO "user" (name, email, locale) VALUES (${name}, ${`${name.toLowerCase()}-${crypto.randomUUID()}@example.test`}, 'en') RETURNING id`;
	return row!.id as string;
}

let counter = 0;
/** A draft protocol whose text is `text`, written by `author`. */
async function newProtocol(
	text: string,
	author: string,
	status: "draft" | "published" = "draft",
): Promise<string> {
	counter += 1;
	// raw-sql: a protocol row with only the columns these tests need.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at, published_at, published_markdown, published_markdown_public)
		VALUES (${`history-2026-12-${String(counter).padStart(2, "0")}`}, ${typeId}, ${status}, now(),
			${status === "published" ? "2026-12-01T10:00:00Z" : null},
			${status === "published" ? text : null}, ${status === "published" ? text : null})
		RETURNING id`;
	const id = row!.id as string;
	await edit(id, author, (t) => t.insert(0, text));
	return id;
}

type YText = {
	insert(at: number, text: string): void;
	delete(at: number, length: number): void;
	toString(): string;
};

/** Applies `change` to the protocol's current document and appends the resulting update as `userId`. */
async function edit(
	protocolId: string,
	userId: string,
	change: (text: YText) => void,
): Promise<void> {
	const { doc } = await store.load(protocolId);
	const before = Y.encodeStateVector(doc);
	change(doc.get("source") as unknown as YText);
	await store.append(protocolId, Y.encodeStateAsUpdate(doc, before), {
		kind: "user",
		userId,
	});
}

const textOf = async (protocolId: string): Promise<string> =>
	(await store.load(protocolId)).doc.get("source").toString();

const refused = (promise: Promise<unknown>, status = 403) =>
	promise.then(
		() => false,
		(error: unknown) => isHttpError(error, status),
	);

const ana = await newUser("Ana");
const ben = await newUser("Ben");
const actor = { kind: "user", id: ana } as const;

describe("reading the history", () => {
	it("refuses readers without internal read, and answers nothing for a missing protocol", async () => {
		const id = await newProtocol("one\n", ana);
		expect(await refused(listVersions(deps, id, member))).toBe(true);
		expect(await refused(readVersion(deps, id, CURRENT, member))).toBe(true);
		expect(
			await refused(compareVersions(deps, id, CURRENT, CURRENT, member)),
		).toBe(true);
		expect(await listVersions(deps, MISSING, board)).toBeUndefined();
		expect(await readVersion(deps, MISSING, CURRENT, board)).toBeUndefined();
		expect(
			await compareVersions(deps, MISSING, CURRENT, CURRENT, board),
		).toBeUndefined();
	});

	it("lists versions newest first with their creators, and reads one with its authors", async () => {
		const id = await newProtocol("one\n", ana);
		const first = await saveCurrentVersion(db, {
			protocolId: id,
			kind: "named",
			label: "Draft",
			createdBy: ana,
		});
		await edit(id, ben, (t) => t.insert(4, "two\n"));
		const second = await saveCurrentVersion(db, {
			protocolId: id,
			kind: "auto",
		});
		const list = await listVersions(deps, id, board);
		expect(list?.map((v) => v.id)).toEqual([second, first]);
		expect(list?.[1]).toMatchObject({
			kind: "named",
			label: "Draft",
			createdBy: { id: ana, name: "Ana" },
		});
		expect(list?.[0]?.createdBy).toBeNull();
		const read = await readVersion(deps, id, second, board);
		expect(read?.markdown).toBe("one\ntwo\n");
		expect(read?.spans?.map((s) => s.userId)).toEqual([ana, ben]);
		expect(read?.users.map((u) => u.name).sort()).toEqual(["Ana", "Ben"]);
		expect((await readVersion(deps, id, CURRENT, board))?.version).toBeNull();
		expect(await readVersion(deps, id, MISSING, board)).toBeUndefined();
	});

	it("reads a version saved without authorship, whose spans are unknown", async () => {
		const id = await newProtocol("one\n", ana);
		const bare = await saveVersion(db, {
			protocolId: id,
			upToId: 0,
			kind: "publish",
			markdown: "old\n",
		});
		const read = await readVersion(deps, id, bare, board);
		expect(read).toMatchObject({ markdown: "old\n", spans: null, users: [] });
	});

	it("compares two versions, and a version with the current text, with the authors of the changes", async () => {
		const id = await newProtocol("one\n", ana);
		const first = await saveCurrentVersion(db, {
			protocolId: id,
			kind: "auto",
		});
		await edit(id, ben, (t) => t.insert(4, "two\n"));
		const diff = await compareVersions(deps, id, first, CURRENT, board);
		const added = diff?.segments.find((s) => s.change === "added");
		expect(added?.text).toBe("two\n");
		expect(added?.author).toEqual({ kind: "user", userId: ben });
		expect(diff?.users.map((u) => u.name).sort()).toEqual(["Ana", "Ben"]);
		expect(
			await compareVersions(deps, id, first, MISSING, board),
		).toBeUndefined();
		expect(
			await compareVersions(deps, id, MISSING, first, board),
		).toBeUndefined();
	});
});

describe("automatic versions", () => {
	it("are saved once for an unchanged text, and again after a change", async () => {
		const id = await newProtocol("one\n", ana);
		expect(await saveAutoVersion(db, id)).toBe(true);
		expect(await saveAutoVersion(db, id)).toBe(false);
		await edit(id, ana, (t) => t.insert(4, "two\n"));
		expect(await saveAutoVersion(db, id)).toBe(true);
		expect((await listVersions(deps, id, board))?.length).toBe(2);
	});
});

describe("naming a version", () => {
	it("saves the current text with its audit entry in one transaction", async () => {
		const id = await newProtocol("one\n", ana);
		const versionId = await db.transaction((tx) =>
			nameVersion(tx, { protocolId: id, label: "Final", userId: ana, actor }),
		);
		const row = await db.query.documentVersion.findFirst({
			where: { id: versionId },
		});
		expect(row).toMatchObject({
			kind: "named",
			label: "Final",
			markdown: "one\n",
		});
		const audit = await db.query.auditLog.findMany({
			where: { action: "core:protocol.version-named" },
		});
		expect(audit.some((entry) => entry.targetId === id)).toBe(true);
	});

	it("leaves nothing behind when the transaction fails after it", async () => {
		const id = await newProtocol("one\n", ana);
		await expect(
			db.transaction(async (tx) => {
				await nameVersion(tx, {
					protocolId: id,
					label: "Lost",
					userId: ana,
					actor,
				});
				throw new Error("later step failed");
			}),
		).rejects.toThrow("later step failed");
		expect(await listVersions(deps, id, board)).toEqual([]);
	});

	it("refuses a missing or published protocol", async () => {
		const done = await newProtocol("one\n", ana, "published");
		expect(
			await refused(
				db.transaction((tx) =>
					nameVersion(tx, { protocolId: done, label: "x", userId: ana, actor }),
				),
				409,
			),
		).toBe(true);
		expect(
			await refused(
				db.transaction((tx) =>
					nameVersion(tx, {
						protocolId: MISSING,
						label: "x",
						userId: ana,
						actor,
					}),
				),
				404,
			),
		).toBe(true);
	});
});

describe("restoring a version", () => {
	const appendIn = (
		...args: Parameters<typeof store.appendIn>
	): ReturnType<typeof store.appendIn> => store.appendIn(...args);

	it("writes a new update, keeps the history and the authors of unchanged lines, and audits it", async () => {
		const id = await newProtocol("one\ntwo\n", ana);
		const old = await saveCurrentVersion(db, {
			protocolId: id,
			kind: "named",
			label: "Old",
		});
		await edit(id, ben, (t) => t.insert(8, "three\n"));
		await edit(id, ben, (t) => t.delete(0, 4));
		const before = (await listVersions(deps, id, board))!.length;
		published.length = 0;

		const result = await db.transaction((tx) =>
			restoreVersion(tx, appendIn, {
				protocolId: id,
				versionId: old,
				userId: ana,
				actor,
				agendaGuard: "enforce",
			}),
		);
		expect(result.changed).toBe(true);
		expect(await textOf(id)).toBe("one\ntwo\n");
		// The room's other instances hear of the update through the bus.
		expect(published.length).toBe(1);
		const list = await listVersions(deps, id, board);
		expect(list?.length).toBe(before + 1);
		expect(list?.[0]).toMatchObject({ kind: "auto", restoredFromId: old });
		expect((await readVersion(deps, id, old, board))?.markdown).toBe(
			"one\ntwo\n",
		);
		const audit = await db.query.auditLog.findMany({
			where: { action: "core:protocol.version-restored" },
		});
		expect(audit.some((entry) => entry.targetId === id)).toBe(true);
		const spans = (await readVersion(deps, id, CURRENT, board))?.spans;
		// "two\n" was never deleted, so it keeps its author; the restored "one\n" is Ana's again.
		expect(spans?.every((span) => span.userId === ana)).toBe(true);
	});

	it("does nothing when the text already equals the version", async () => {
		const id = await newProtocol("one\n", ana);
		const old = await saveCurrentVersion(db, {
			protocolId: id,
			kind: "named",
			label: "Same",
		});
		const result = await db.transaction((tx) =>
			restoreVersion(tx, appendIn, {
				protocolId: id,
				versionId: old,
				userId: ana,
				actor,
				agendaGuard: "enforce",
			}),
		);
		expect(result).toEqual({ changed: false });
		expect((await listVersions(deps, id, board))?.length).toBe(1);
	});

	it("rolls the update back with the transaction", async () => {
		const id = await newProtocol("one\n", ana);
		const old = await saveCurrentVersion(db, {
			protocolId: id,
			kind: "named",
			label: "Old",
		});
		await edit(id, ana, (t) => t.insert(4, "two\n"));
		await expect(
			db.transaction(async (tx) => {
				await restoreVersion(tx, appendIn, {
					protocolId: id,
					versionId: old,
					userId: ana,
					actor,
					agendaGuard: "enforce",
				});
				throw new Error("later step failed");
			}),
		).rejects.toThrow("later step failed");
		expect(await textOf(id)).toBe("one\ntwo\n");
	});

	it("refuses an unknown version, a version of another protocol, a missing and a published protocol", async () => {
		const id = await newProtocol("one\n", ana);
		const other = await newProtocol("other\n", ana);
		const foreign = await saveCurrentVersion(db, {
			protocolId: other,
			kind: "auto",
		});
		const run = (protocolId: string, versionId: string) =>
			db.transaction((tx) =>
				restoreVersion(tx, appendIn, {
					protocolId,
					versionId,
					userId: ana,
					actor,
					agendaGuard: "enforce",
				}),
			);
		expect(await refused(run(id, MISSING), 404)).toBe(true);
		expect(await refused(run(id, foreign), 404)).toBe(true);
		expect(await refused(run(MISSING, foreign), 404)).toBe(true);
		const done = await newProtocol("one\n", ana, "published");
		const doneVersion = await saveCurrentVersion(db, {
			protocolId: done,
			kind: "auto",
		});
		expect(await refused(run(done, doneVersion), 409)).toBe(true);
	});
});

describe("the agenda guard of a restore", () => {
	const answering = (allowed: boolean) =>
		({
			can: (_actor: Actor, permission: string) =>
				allowed && permission === "core:protocol.agenda.override",
		}) as unknown as Policy;

	it("audits a user who may override a locked agenda, and enforces the lock for anyone else", async () => {
		const id = await newProtocol("## One\n", ana);
		expect(await agendaGuardOf(db, board, answering(true), id)).toBe("audit");
		expect(await agendaGuardOf(db, board, answering(false), id)).toBe(
			"enforce",
		);
	});

	it("refuses a missing protocol", async () => {
		expect(
			await refused(agendaGuardOf(db, board, answering(true), MISSING), 404),
		).toBe(true);
	});
});
