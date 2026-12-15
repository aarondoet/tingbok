import * as Y from "@y/y";
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { auditAgendaRestructured } from "../audit/core.ts";
import { documentUpdate } from "../db/schema/index.ts";
import { migrateDatabase } from "../db/migrate.ts";
import type { Jobs } from "../jobs/types.ts";
import { compactProtocol } from "./compaction.ts";
import { AUTO_VERSION_DELAY, AUTO_VERSION_JOB, COMPACT_JOB } from "./keys.ts";
import {
	AgendaLocked,
	createCollabStore,
	type AttributionRecord,
	type CollabStore,
} from "./store.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 6);
afterAll(close);

// raw-sql: a meeting type, the parent of every protocol in these tests.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BM') RETURNING id`;
const typeId = type!.id as string;

let counter = 0;
/** A planned protocol with a fresh slug. */
async function newProtocol(): Promise<string> {
	counter += 1;
	// raw-sql: a planned protocol with only the required columns.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id)
		VALUES (${`board-2026-12-${String(counter).padStart(2, "0")}`}, ${typeId})
		RETURNING id`;
	return row!.id as string;
}

/** A user, the author of a user-made update. */
async function newUser(): Promise<string> {
	// raw-sql: one user; the tests need a real row for the foreign key.
	const [row] = await database.sql`
		INSERT INTO "user" (name, email, locale) VALUES ('Ada', ${`ada-${crypto.randomUUID()}@example.test`}, 'en') RETURNING id`;
	return row!.id as string;
}

/** The text of a Yjs document, the one the tests write to. */
const textOf = (doc: Y.Doc) => doc.get("t").toString();

/** Applies one edit to `doc` and returns just that edit as an update. */
function edit(doc: Y.Doc, text: string): Uint8Array {
	const before = Y.encodeStateVector(doc);
	const ytext = doc.get("t");
	ytext.insert(ytext.length, text);
	return Y.encodeStateAsUpdate(doc, before);
}

function recorder() {
	const attributions: AttributionRecord[] = [];
	const published: { channel: string; payload: string }[] = [];
	const bus = {
		publish: vi.fn(async (_tx: unknown, channel: string, payload: string) => {
			published.push({ channel, payload });
		}),
	};
	const jobs = { enqueue: vi.fn(async () => null) };
	const store = (
		extra: Partial<Parameters<typeof createCollabStore>[0]> = {},
	): CollabStore =>
		createCollabStore({
			database: db,
			bus,
			jobs: jobs as unknown as Pick<Jobs, "enqueue">,
			recordAttribution: async (_tx, record) => {
				attributions.push(record);
			},
			recordAgendaRestructured: auditAgendaRestructured,
			...extra,
		});
	return { attributions, published, bus, jobs, store };
}

describe("appending an update", () => {
	it("stores the update, records its attribution and publishes it in the same transaction", async () => {
		const protocolId = await newProtocol();
		const { attributions, published, bus, store } = recorder();
		const doc = new Y.Doc();
		const update = edit(doc, "hello");

		const id = await store().append(protocolId, update, {
			kind: "user",
			userId: await newUser(),
		});

		const rows = await db.query.documentUpdate.findMany({
			where: { protocolId },
		});
		expect(rows.map((row) => row.id)).toEqual([id]);
		expect(rows[0]!.actorKind).toBe("user");
		expect(attributions).toEqual([
			expect.objectContaining({ protocolId, updateId: id, actor: "user" }),
		]);
		expect(bus.publish).toHaveBeenCalledWith(
			expect.anything(),
			"collab",
			`${protocolId}:${id}`,
		);
		expect(published).toEqual([
			{ channel: "collab", payload: `${protocolId}:${id}` },
		]);
	});

	it("attributes a system edit to no user", async () => {
		const protocolId = await newProtocol();
		const { attributions, store } = recorder();
		const id = await store().append(protocolId, edit(new Y.Doc(), "system"), {
			kind: "system",
		});
		expect(attributions).toEqual([
			expect.objectContaining({ updateId: id, userId: null, actor: "system" }),
		]);
		const [row] = await db.query.documentUpdate.findMany({
			where: { protocolId },
		});
		expect(row).toMatchObject({ actorKind: "system", userId: null });
	});

	it("writes nothing and publishes nothing when the attribution fails", async () => {
		const protocolId = await newProtocol();
		const { published, store } = recorder();
		const failing = createCollabStore({
			database: db,
			bus: {
				publish: async (_tx, _c, payload) =>
					void published.push({ channel: "collab", payload }),
			},
			jobs: { enqueue: async () => null },
			recordAttribution: async () => {
				throw new Error("attribution store down");
			},
		});
		await expect(
			failing.append(protocolId, edit(new Y.Doc(), "lost"), { kind: "system" }),
		).rejects.toThrow("attribution store down");
		expect(
			await db.query.documentUpdate.findMany({ where: { protocolId } }),
		).toEqual([]);
		expect(published).toEqual([]);
		// The working store is unaffected.
		await store().append(protocolId, edit(new Y.Doc(), "kept"), {
			kind: "system",
		});
		expect(
			await db.query.documentUpdate.findMany({ where: { protocolId } }),
		).toHaveLength(1);
	});

	it("queues a compaction job once the log reaches the threshold", async () => {
		const protocolId = await newProtocol();
		const { jobs, store } = recorder();
		const threshold = store({ compactAfter: 3 });
		const doc = new Y.Doc();
		await threshold.append(protocolId, edit(doc, "a"), { kind: "system" });
		await threshold.append(protocolId, edit(doc, "b"), { kind: "system" });
		expect(jobs.enqueue).not.toHaveBeenCalledWith(
			COMPACT_JOB,
			expect.anything(),
			expect.anything(),
		);
		await threshold.append(protocolId, edit(doc, "c"), { kind: "system" });
		expect(jobs.enqueue).toHaveBeenCalledWith(
			COMPACT_JOB,
			{ protocolId },
			{ tx: expect.anything(), singletonKey: protocolId },
		);
	});
});

describe("automatic versions", () => {
	it("queues one keyed, delayed job per append, in the appending transaction", async () => {
		const protocolId = await newProtocol();
		const { jobs, store } = recorder();
		await store().append(protocolId, edit(new Y.Doc(), "a"), {
			kind: "system",
		});
		expect(jobs.enqueue).toHaveBeenCalledWith(
			AUTO_VERSION_JOB,
			{ protocolId },
			{
				tx: expect.anything(),
				singletonKey: protocolId,
				delay: AUTO_VERSION_DELAY,
			},
		);
	});
});

describe("appending in the caller's transaction", () => {
	it("commits with the caller and is gone after its rollback", async () => {
		const protocolId = await newProtocol();
		const { store } = recorder();
		const appended = store();
		await expect(
			db.transaction(async (tx) => {
				await appended.appendIn(tx, protocolId, edit(new Y.Doc(), "x"), {
					kind: "system",
				});
				throw new Error("later step failed");
			}),
		).rejects.toThrow("later step failed");
		expect(
			await db.query.documentUpdate.findMany({ where: { protocolId } }),
		).toEqual([]);
		await db.transaction((tx) =>
			appended.appendIn(tx, protocolId, edit(new Y.Doc(), "y"), {
				kind: "system",
			}),
		);
		expect(
			await db.query.documentUpdate.findMany({ where: { protocolId } }),
		).toHaveLength(1);
	});
});

describe("loading a document", () => {
	it("is empty for a protocol without a log", async () => {
		const protocolId = await newProtocol();
		const { doc, upToId } = await recorder().store().load(protocolId);
		expect(textOf(doc)).toBe("");
		expect(upToId).toBe(0);
	});

	it("replays the updates in id order and reports the last id", async () => {
		const protocolId = await newProtocol();
		const { store } = recorder();
		const writer = new Y.Doc();
		const ids: number[] = [];
		for (const part of ["one ", "two ", "three"]) {
			ids.push(
				await store().append(protocolId, edit(writer, part), {
					kind: "system",
				}),
			);
		}
		const { doc, upToId } = await store().load(protocolId);
		expect(textOf(doc)).toBe("one two three");
		expect(upToId).toBe(ids.at(-1));
	});
});

describe("catching up", () => {
	it("returns the updates above the watermark, including ones committed out of order", async () => {
		const protocolId = await newProtocol();
		const { store } = recorder();
		const writer = new Y.Doc();

		// An update whose transaction is still open when a later one commits (a forced out-of-order commit).
		const late = edit(new Y.Doc(), "late");
		let lateId = 0;
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const inserted = new Promise<void>((resolve) => {
			void db.transaction(async (tx) => {
				const [row] = await tx
					.insert(documentUpdate)
					.values({ protocolId, update: late, actorKind: "system" })
					.returning({ id: documentUpdate.id });
				lateId = row!.id;
				resolve();
				await gate;
			});
		});
		await inserted;

		const laterId = await store().append(protocolId, edit(writer, "early"), {
			kind: "system",
		});
		expect(laterId).toBeGreaterThan(lateId);

		const before = await store().readSince(protocolId, laterId);
		expect(before).toEqual({
			kind: "updates",
			updates: [expect.objectContaining({ id: laterId })],
		});

		release();
		// Wait until the late transaction has committed: it is visible to a fresh read.
		await vi.waitFor(async () => {
			const rows = await db.query.documentUpdate.findMany({
				where: { protocolId, id: lateId },
			});
			expect(rows).toHaveLength(1);
		});

		const after = await store().readSince(protocolId, laterId);
		expect(after.kind).toBe("updates");
		if (after.kind !== "updates") return;
		expect(after.updates.map((row) => row.id)).toEqual([lateId, laterId]);
	});

	it("asks for a reload when compaction has merged updates the watermark still needs", async () => {
		const protocolId = await newProtocol();
		const { store } = recorder();
		const writer = new Y.Doc();
		const first = await store().append(protocolId, edit(writer, "x"), {
			kind: "system",
		});
		await store().append(protocolId, edit(writer, "y"), { kind: "system" });
		await compactProtocol(db, protocolId);
		expect(await store().readSince(protocolId, first - 1)).toEqual({
			kind: "reload",
		});
	});

	it("returns nothing new at the watermark of the newest update", async () => {
		const protocolId = await newProtocol();
		const { store } = recorder();
		const id = await store().append(protocolId, edit(new Y.Doc(), "z"), {
			kind: "system",
		});
		const result = await store().readSince(protocolId, id);
		expect(result).toMatchObject({ kind: "updates" });
		if (result.kind !== "updates") return;
		expect(result.updates.map((row) => row.id)).toEqual([id]);
	});
});

describe("saving a version", () => {
	it("stores the text with its kind, label and author", async () => {
		const protocolId = await newProtocol();
		const { store } = recorder();
		// raw-sql: one user, the author of a named version.
		const [account] = await database.sql`
			INSERT INTO "user" (name, email, locale) VALUES ('Ada', ${`ada-${crypto.randomUUID()}@example.test`}, 'en') RETURNING id`;
		const userId = account!.id as string;
		const versionId = await store().saveVersion({
			protocolId,
			upToId: 7,
			kind: "named",
			label: "before the vote",
			markdown: "# Minutes",
			createdBy: userId,
		});
		const row = await db.query.documentVersion.findFirst({
			where: { id: versionId },
		});
		expect(row).toMatchObject({
			protocolId,
			upToId: 7,
			kind: "named",
			label: "before the vote",
			markdown: "# Minutes",
			createdBy: userId,
		});
	});

	it("stores an automatic version without label or author", async () => {
		const protocolId = await newProtocol();
		const { store } = recorder();
		const versionId = await store().saveVersion({
			protocolId,
			upToId: 0,
			kind: "auto",
			markdown: "",
		});
		const row = await db.query.documentVersion.findFirst({
			where: { id: versionId },
		});
		expect(row).toMatchObject({ kind: "auto", label: null, createdBy: null });
	});
});

describe("the log's constraints", () => {
	it("rejects an actor that is neither a user nor the system", async () => {
		const protocolId = await newProtocol();
		// raw-sql: a row the store never writes, to check the actor constraint.
		await expect(
			database.sql`INSERT INTO document_update (protocol_id, update, actor_kind) VALUES (${protocolId}, '\\x00', 'robot')`,
		).rejects.toThrow(/document_update_actor/);
	});

	it("removes a protocol's log, state and versions with the protocol", async () => {
		const protocolId = await newProtocol();
		const { store } = recorder();
		await store().append(protocolId, edit(new Y.Doc(), "gone"), {
			kind: "system",
		});
		await compactProtocol(db, protocolId);
		await store().saveVersion({
			protocolId,
			upToId: 1,
			kind: "auto",
			markdown: "",
		});
		// raw-sql: deleting the protocol, to check the cascades.
		await database.sql`DELETE FROM protocol WHERE id = ${protocolId}`;
		expect(
			await db.query.documentUpdate.findMany({ where: { protocolId } }),
		).toEqual([]);
		expect(
			await db.query.documentState.findFirst({ where: { protocolId } }),
		).toBeUndefined();
		expect(
			await db.query.documentVersion.findMany({ where: { protocolId } }),
		).toEqual([]);
	});
});

describe("the agenda lock", () => {
	const BODY = "## One\n\nbody\n\n## Two\n\nmore\n";
	/** The offset where the last line of `BODY` ends, after its line ending. */
	const TEXT_END = BODY.length;

	/** Applies an edit to the shared source text of `doc` and returns just that edit. */
	function sourceEdit(doc: Y.Doc, change: (text: Y.Node) => void): Uint8Array {
		const before = Y.encodeStateVector(doc);
		doc.transact(() => change(doc.get("source") as Y.Node));
		return Y.encodeStateAsUpdate(doc, before);
	}

	/** A protocol whose agenda holds two items, written by a user, and a copy of its document. */
	async function lockedProtocol(locked: boolean) {
		const protocolId = await newProtocol();
		const doc = new Y.Doc();
		const seed = sourceEdit(doc, (text) => text.insert(0, BODY));
		const { store } = recorder();
		await store().append(protocolId, seed, {
			kind: "user",
			userId: await newUser(),
		});
		if (locked) {
			// raw-sql: the rules engine sets this column; the test sets it directly.
			await database.sql`UPDATE protocol SET agenda_locked_at = now() WHERE id = ${protocolId}`;
		}
		return { protocolId, doc, store, userId: await newUser() };
	}

	/** A copy of the stored document, so an edit made on it applies to what the room holds. */
	function copyOf(doc: Y.Doc): Y.Doc {
		const copy = new Y.Doc();
		Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
		return copy;
	}

	it("refuses an outline change from a user without the override and stores nothing", async () => {
		const { protocolId, doc, store, userId } = await lockedProtocol(true);
		const structural = sourceEdit(copyOf(doc), (text) =>
			text.insert(0, "## Zero\n\n"),
		);

		await expect(
			store().append(
				protocolId,
				structural,
				{ kind: "user", userId },
				"enforce",
			),
		).rejects.toBeInstanceOf(AgendaLocked);
		const rows = await db.query.documentUpdate.findMany({
			where: { protocolId },
		});
		expect(rows).toHaveLength(1);
	});

	it("accepts a content change to the agenda items on a locked agenda", async () => {
		const { protocolId, doc, store, userId } = await lockedProtocol(true);
		const content = sourceEdit(copyOf(doc), (text) =>
			text.insert(BODY.indexOf("more") + 4, "even "),
		);

		const id = await store().append(
			protocolId,
			content,
			{ kind: "user", userId },
			"enforce",
		);
		expect(id).toBeGreaterThan(0);
	});

	it("lets an override user change the outline of a locked agenda and records the change", async () => {
		const { protocolId, doc, store, userId } = await lockedProtocol(true);
		const structural = sourceEdit(copyOf(doc), (text) =>
			text.insert(0, "## Zero\n\n"),
		);

		await store().append(
			protocolId,
			structural,
			{ kind: "user", userId },
			"audit",
		);
		const entries = await db.query.auditLog.findMany({
			where: {
				action: "core:protocol.agenda-restructured",
				targetId: protocolId,
			},
		});
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({ actorId: userId });
	});

	it("does not check an agenda that is not locked", async () => {
		const { protocolId, doc, store, userId } = await lockedProtocol(false);
		const structural = sourceEdit(copyOf(doc), (text) =>
			text.insert(0, "## Zero\n\n"),
		);

		await expect(
			store().append(
				protocolId,
				structural,
				{ kind: "user", userId },
				"enforce",
			),
		).resolves.toBeGreaterThan(0);
	});

	it("refuses a change that a before-store handler turns into a change of the structure", async () => {
		const { protocolId, doc, store, userId } = await lockedProtocol(true);
		const content = sourceEdit(copyOf(doc), (text) =>
			text.insert(TEXT_END, "more"),
		);
		const handler = {
			active: () => true,
			run: async ({ text }: { text: string }) =>
				text.startsWith("## Zero") ? text : `## Zero\n\n${text}`,
		};

		await expect(
			store({ beforeStore: handler }).append(
				protocolId,
				content,
				{ kind: "user", userId },
				"enforce",
			),
		).rejects.toBeInstanceOf(AgendaLocked);
	});

	it("passes an error from the first attempt on, without retrying it under the exclusive lock", async () => {
		const { protocolId, doc, store, userId } = await lockedProtocol(false);
		const content = sourceEdit(copyOf(doc), (text) =>
			text.insert(TEXT_END, "more"),
		);
		const failing = {
			active: () => true,
			run: async () => {
				throw new Error("the handler failed");
			},
		};

		await expect(
			store({ beforeStore: failing }).append(
				protocolId,
				content,
				{ kind: "user", userId },
				"enforce",
			),
		).rejects.toThrow("the handler failed");
	});

	it("refuses an override's change when no audit recorder is configured, rather than leave it unrecorded", async () => {
		const { protocolId, doc, store, userId } = await lockedProtocol(true);
		const structural = sourceEdit(copyOf(doc), (text) =>
			text.insert(0, "## Zero\n\n"),
		);

		await expect(
			store({ recordAgendaRestructured: undefined }).append(
				protocolId,
				structural,
				{ kind: "user", userId },
				"audit",
			),
		).rejects.toThrow("audit recorder");
	});

	it("refuses an outline change in the caller's transaction on a locked agenda", async () => {
		const { protocolId, doc, store, userId } = await lockedProtocol(true);
		const structural = sourceEdit(copyOf(doc), (text) =>
			text.insert(0, "## Zero\n\n"),
		);

		await expect(
			db.transaction((tx) =>
				store().appendIn(
					tx,
					protocolId,
					structural,
					{ kind: "user", userId },
					"enforce",
				),
			),
		).rejects.toBeInstanceOf(AgendaLocked);
	});
});
