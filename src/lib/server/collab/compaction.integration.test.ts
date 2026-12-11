import * as Y from "@y/y";
import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { compactProtocol, collabJobs } from "./compaction.ts";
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
		VALUES (${`compact-2026-12-${String(counter).padStart(2, "0")}`}, ${typeId})
		RETURNING id`;
	return row!.id as string;
}

const textOf = (doc: Y.Doc) => doc.get("t").toString();

/** Applies one edit to `doc` and returns just that edit as an update. */
function edit(doc: Y.Doc, text: string): Uint8Array {
	const before = Y.encodeStateVector(doc);
	const ytext = doc.get("t");
	ytext.insert(ytext.length, text);
	return Y.encodeStateAsUpdate(doc, before);
}

function store(): CollabStore {
	return createCollabStore({
		database: db,
		bus: { publish: async () => {} },
		jobs: { enqueue: async () => null },
		recordAttribution: async () => {},
	});
}

async function logRows(protocolId: string): Promise<number> {
	return (await db.query.documentUpdate.findMany({ where: { protocolId } }))
		.length;
}

describe("compacting a log", () => {
	it("merges the updates into the state, deletes them and keeps the text", async () => {
		const protocolId = await newProtocol();
		const writer = new Y.Doc();
		let last = 0;
		for (const part of ["alpha ", "beta ", "gamma"]) {
			last = await store().append(protocolId, edit(writer, part), {
				kind: "system",
			});
		}
		expect(await compactProtocol(db, protocolId)).toBe(3);

		expect(await logRows(protocolId)).toBe(0);
		const state = await db.query.documentState.findFirst({
			where: { protocolId },
		});
		expect(state?.upToId).toBe(last);
		const { doc, upToId } = await store().load(protocolId);
		expect(textOf(doc)).toBe("alpha beta gamma");
		expect(upToId).toBe(last);
	});

	it("does nothing when there is no update to merge", async () => {
		const protocolId = await newProtocol();
		expect(await compactProtocol(db, protocolId)).toBe(0);
		expect(
			await db.query.documentState.findFirst({ where: { protocolId } }),
		).toBeUndefined();
	});

	it("merges later updates into an existing state", async () => {
		const protocolId = await newProtocol();
		const writer = new Y.Doc();
		await store().append(protocolId, edit(writer, "one "), { kind: "system" });
		await compactProtocol(db, protocolId);
		await store().append(protocolId, edit(writer, "two"), { kind: "system" });
		expect(await compactProtocol(db, protocolId)).toBe(1);
		const { doc } = await store().load(protocolId);
		expect(textOf(doc)).toBe("one two");
	});

	it("a second compaction after the first finds nothing to merge", async () => {
		const protocolId = await newProtocol();
		await store().append(protocolId, edit(new Y.Doc(), "x"), {
			kind: "system",
		});
		expect(await compactProtocol(db, protocolId)).toBe(1);
		expect(await compactProtocol(db, protocolId)).toBe(0);
	});

	it("keeps every update when several compactors run at once", async () => {
		const protocolId = await newProtocol();
		const writer = new Y.Doc();
		for (let i = 0; i < 20; i += 1) {
			await store().append(protocolId, edit(writer, `${i},`), {
				kind: "system",
			});
		}
		const merged = await Promise.all([
			compactProtocol(db, protocolId),
			compactProtocol(db, protocolId),
			compactProtocol(db, protocolId),
		]);
		expect(merged.reduce((sum, n) => sum + n, 0)).toBe(20);
		const { doc } = await store().load(protocolId);
		expect(textOf(doc)).toBe(
			Array.from({ length: 20 }, (_, i) => `${i},`).join(""),
		);
	});

	it("loses no update that is appended while compaction runs", async () => {
		const protocolId = await newProtocol();
		const writers = Array.from({ length: 4 }, () => new Y.Doc());
		const appends: Promise<number>[] = [];
		const compactions: Promise<number>[] = [];
		for (let round = 0; round < 8; round += 1) {
			for (const [index, writer] of writers.entries()) {
				appends.push(
					store().append(protocolId, edit(writer, `[${index}.${round}]`), {
						kind: "system",
					}),
				);
			}
			compactions.push(compactProtocol(db, protocolId));
		}
		await Promise.all([...appends, ...compactions]);
		const { doc } = await store().load(protocolId);
		const text = textOf(doc);
		for (let index = 0; index < writers.length; index += 1) {
			for (let round = 0; round < 8; round += 1) {
				expect(text).toContain(`[${index}.${round}]`);
			}
		}
		expect(text).toHaveLength(writers.length * 8 * 5);
	});
});

describe("the compaction job", () => {
	it("is keyed and runs the compaction of its protocol", async () => {
		const protocolId = await newProtocol();
		await store().append(protocolId, edit(new Y.Doc(), "job"), {
			kind: "system",
		});
		const [job] = collabJobs({ database: db });
		expect(job).toMatchObject({ name: "core:collab/compact", keyed: true });
		await job!.handler({ protocolId }, {} as never);
		expect(await logRows(protocolId)).toBe(0);
		const { doc } = await store().load(protocolId);
		expect(textOf(doc)).toBe("job");
	});

	it("writes an automatic version after a compaction that merged updates, and none for an empty log", async () => {
		const protocolId = await newProtocol();
		const doc = new Y.Doc();
		const before = Y.encodeStateVector(doc);
		(doc.get("source") as Y.Node).insert(0, "versioned");
		await store().append(protocolId, Y.encodeStateAsUpdate(doc, before), {
			kind: "system",
		});
		const job = collabJobs({ database: db }).find(
			(definition) => definition.name === "core:collab/compact",
		)!;
		await job.handler({ protocolId }, {} as never);
		const versions = () =>
			db.query.documentVersion.findMany({ where: { protocolId } });
		expect((await versions()).map((v) => [v.kind, v.markdown])).toEqual([
			["auto", "versioned"],
		]);
		// Nothing left to merge: no further version.
		await job.handler({ protocolId }, {} as never);
		expect(await versions()).toHaveLength(1);
	});

	it("runs the automatic version job, which saves a version only for a changed text", async () => {
		const protocolId = await newProtocol();
		const doc = new Y.Doc();
		(doc.get("source") as Y.Node).insert(0, "text");
		await store().append(protocolId, Y.encodeStateAsUpdate(doc), {
			kind: "system",
		});
		const job = collabJobs({ database: db }).find(
			(definition) => definition.name === "core:collab/auto-version",
		)!;
		expect(job.keyed).toBe(true);
		await job.handler({ protocolId }, {} as never);
		await job.handler({ protocolId }, {} as never);
		expect(
			await db.query.documentVersion.findMany({ where: { protocolId } }),
		).toHaveLength(1);
	});
});
