import * as Y from "@y/y";
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import type { Jobs } from "../jobs/types.ts";
import { compactProtocol } from "./compaction.ts";
import { blame, recordAttribution, type BlameSegment } from "./attribution.ts";
import { createCollabStore, type CollabStore } from "./store.ts";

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
		VALUES (${`attribution-2026-12-${String(counter).padStart(2, "0")}`}, ${typeId})
		RETURNING id`;
	return row!.id as string;
}

/** A user, the author of the connection's updates. */
async function newUser(name: string): Promise<string> {
	// raw-sql: one user; the tests need a real row for the foreign key.
	const [row] = await database.sql`
		INSERT INTO "user" (name, email, locale) VALUES (${name}, ${`${name.toLowerCase()}-${crypto.randomUUID()}@example.test`}, 'en') RETURNING id`;
	return row!.id as string;
}

/** The store with the real recorder; the bus and the jobs are not part of attribution. */
const bus = { publish: vi.fn(async () => undefined) };
const jobs = { enqueue: vi.fn(async () => null) };
const store: CollabStore = createCollabStore({
	database: db,
	bus,
	jobs: jobs as unknown as Pick<Jobs, "enqueue">,
	recordAttribution,
});

const blameOf = (protocolId: string): Promise<BlameSegment[]> =>
	blame({ database: db, load: (id) => store.load(id) }, protocolId, "t");

/** The author of each character of the current text, for checks that do not depend on the order of segments. */
function authorOfEachCharacter(segments: BlameSegment[]): string[] {
	return segments.flatMap((segment) =>
		[...segment.text].map((character) => {
			const author =
				segment.author.kind === "user"
					? `user:${segment.author.userId}`
					: segment.author.kind;
			return `${character}=${author}`;
		}),
	);
}

/** Applies one edit made by `doc` and returns just that edit as an update. */
function editOf(
	doc: Y.Doc,
	change: (text: ReturnType<Y.Doc["get"]>) => void,
): Uint8Array {
	const before = Y.encodeStateVector(doc);
	change(doc.get("t"));
	return Y.encodeStateAsUpdate(doc, before);
}

describe("attribution of the current text", () => {
	it("attributes each insertion to the user of its connection and the server's own edits to the system", async () => {
		const protocolId = await newProtocol();
		const ada = await newUser("Ada");
		const writer = new Y.Doc();
		writer.clientID = 11;
		await store.append(
			protocolId,
			editOf(writer, (text) => text.insert(0, "Hello")),
			{ kind: "user", userId: ada },
		);
		await store.append(
			protocolId,
			editOf(writer, (text) => text.insert(5, " (auto)")),
			{ kind: "system" },
		);

		const segments = await blameOf(protocolId);
		expect(segments.map((segment) => [segment.text, segment.author])).toEqual([
			["Hello", { kind: "user", userId: ada }],
			[" (auto)", { kind: "system" }],
		]);
		for (const segment of segments) expect(segment.at).not.toBeNull();
	});

	it("attributes a client that claims another client ID to its own connection's user", async () => {
		const protocolId = await newProtocol();
		const ada = await newUser("Ada");
		const bob = await newUser("Bob");
		// Ada's client: client ID 1, inserts "Hello".
		const adaDoc = new Y.Doc();
		adaDoc.clientID = 1;
		const original = editOf(adaDoc, (text) => text.insert(0, "Hello"));
		await store.append(protocolId, original, { kind: "user", userId: ada });

		// Bob's client claims client ID 1 and types ten characters from a fresh clock. The first five
		// ids are Ada's, so Yjs drops them as duplicates; the other five are new and are Bob's.
		const bobDoc = new Y.Doc();
		bobDoc.clientID = 1;
		bobDoc.get("t").insert(0, "xxxxxxxxxx");
		await store.append(protocolId, Y.encodeStateAsUpdate(bobDoc), {
			kind: "user",
			userId: bob,
		});
		// Bob also resends Ada's original update: its ids already belong to Ada.
		await store.append(protocolId, original, { kind: "user", userId: bob });

		const characters = authorOfEachCharacter(await blameOf(protocolId));
		expect(characters.sort()).toEqual(
			[
				`H=user:${ada}`,
				`e=user:${ada}`,
				`l=user:${ada}`,
				`l=user:${ada}`,
				`o=user:${ada}`,
				...Array(5).fill(`x=user:${bob}`),
			].sort(),
		);
	});

	it("keeps the attribution of every piece after compaction merges the log", async () => {
		const protocolId = await newProtocol();
		const ada = await newUser("Ada");
		const bob = await newUser("Bob");
		const adaDoc = new Y.Doc();
		adaDoc.clientID = 21;
		const bobDoc = new Y.Doc();
		bobDoc.clientID = 22;
		const parts: Array<[string, string]> = [
			[ada, "alpha "],
			[bob, "beta "],
			[ada, "gamma"],
		];
		for (const [userId, text] of parts) {
			const doc = userId === ada ? adaDoc : bobDoc;
			const update = editOf(doc, (ytext) => ytext.insert(ytext.length, text));
			await store.append(protocolId, update, { kind: "user", userId });
			Y.applyUpdate(adaDoc, update);
			Y.applyUpdate(bobDoc, update);
		}
		const before = (await blameOf(protocolId)).map((segment) => [
			segment.text,
			segment.author,
			segment.at?.toString(),
		]);

		expect(await compactProtocol(db, protocolId)).toBe(3);
		expect(
			await db.query.documentUpdate.findMany({ where: { protocolId } }),
		).toHaveLength(0);
		const after = (await blameOf(protocolId)).map((segment) => [
			segment.text,
			segment.author,
			segment.at?.toString(),
		]);

		expect(after).toEqual(before);
		expect(after.map((segment) => segment[1])).toEqual([
			{ kind: "user", userId: ada },
			{ kind: "user", userId: bob },
			{ kind: "user", userId: ada },
		]);
	});

	it("attributes a restored text to the user who restored it", async () => {
		const protocolId = await newProtocol();
		const ada = await newUser("Ada");
		const bob = await newUser("Bob");
		const adaDoc = new Y.Doc();
		adaDoc.clientID = 31;
		await store.append(
			protocolId,
			editOf(adaDoc, (text) => text.insert(0, "Original text")),
			{ kind: "user", userId: ada },
		);
		// Bob replaces the text with a later edit ...
		const { doc } = await store.load(protocolId);
		const bobDoc = new Y.Doc();
		bobDoc.clientID = 32;
		Y.applyUpdate(bobDoc, Y.encodeStateAsUpdate(doc));
		await store.append(
			protocolId,
			editOf(bobDoc, (text) => {
				text.delete(0, text.length);
				text.insert(0, "Replaced");
			}),
			{ kind: "user", userId: bob },
		);
		// ... and restores the original: the restored text is Bob's new edit.
		const current = await store.load(protocolId);
		const restorer = new Y.Doc();
		restorer.clientID = 33;
		Y.applyUpdate(restorer, Y.encodeStateAsUpdate(current.doc));
		await store.append(
			protocolId,
			editOf(restorer, (text) => {
				text.delete(0, text.length);
				text.insert(0, "Original text");
			}),
			{ kind: "user", userId: bob },
		);

		const segments = await blameOf(protocolId);
		expect(segments.map((segment) => [segment.text, segment.author])).toEqual([
			["Original text", { kind: "user", userId: bob }],
		]);
	});

	it("names no user for text whose author has been deleted", async () => {
		const protocolId = await newProtocol();
		const removed = await newUser("Removed");
		const writer = new Y.Doc();
		writer.clientID = 41;
		await store.append(
			protocolId,
			editOf(writer, (text) => text.insert(0, "kept")),
			{ kind: "user", userId: removed },
		);
		// raw-sql: deleting the user sets the attribution's user to null.
		await database.sql`DELETE FROM "user" WHERE id = ${removed}`;

		expect(await blameOf(protocolId)).toEqual([
			expect.objectContaining({
				text: "kept",
				author: { kind: "user", userId: null },
			}),
		]);
	});

	it("reports text written before attribution existed as unknown", async () => {
		const protocolId = await newProtocol();
		const writer = new Y.Doc();
		writer.clientID = 51;
		// A store whose recorder writes nothing: the update is in the log, with no attribution row.
		const unattributed = createCollabStore({
			database: db,
			bus,
			jobs: jobs as unknown as Pick<Jobs, "enqueue">,
			recordAttribution: async () => {},
		});
		await unattributed.append(
			protocolId,
			editOf(writer, (text) => text.insert(0, "legacy")),
			{ kind: "system" },
		);

		expect(await blameOf(protocolId)).toEqual([
			{ text: "legacy", author: { kind: "unknown" }, at: null },
		]);
	});
});

describe("the attribution table", () => {
	it("accepts only the two actor kinds", async () => {
		const protocolId = await newProtocol();
		await expect(
			// raw-sql: an invalid actor kind must be refused by the check constraint.
			database.sql`
				INSERT INTO document_attribution (protocol_id, update_id, actor_kind, inserts, deletes)
				VALUES (${protocolId}, 1, 'robot', '\\x00', '\\x00')`,
		).rejects.toThrow(/document_attribution_actor/);
	});

	it("is removed with its protocol", async () => {
		const protocolId = await newProtocol();
		await store.append(
			protocolId,
			editOf(new Y.Doc(), (text) => text.insert(0, "gone")),
			{ kind: "system" },
		);
		// raw-sql: deleting the protocol cascades to its attribution rows.
		await database.sql`DELETE FROM protocol WHERE id = ${protocolId}`;
		// raw-sql: count the rows that should be gone.
		const [{ count }] = await database.sql`
			SELECT count(*)::int AS count FROM document_attribution WHERE protocol_id = ${protocolId}`;
		expect(count).toBe(0);
	});
});
