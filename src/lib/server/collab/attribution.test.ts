import * as Y from "@y/y";
import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import type { Database, Transaction } from "../db/client.ts";
import type { DocumentAttributionRow } from "../db/schema/index.ts";
import { authorMap, blame, recordAttribution, spansOf } from "./attribution.ts";

const at = (iso: string) => Temporal.Instant.from(iso);
const ADA = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";

/** A doc whose text is written by a client with `clientID`; returns the update of one edit. */
function edit(
	doc: Y.Doc,
	insertAt: number,
	text: string,
	remove = 0,
): Uint8Array {
	const before = Y.encodeStateVector(doc);
	const ytext = doc.get("t");
	ytext.delete(insertAt, remove);
	ytext.insert(insertAt, text);
	return Y.encodeStateAsUpdate(doc, before);
}

/** The attribution row the store would write for `update`, as the database returns it. */
function row(
	update: Uint8Array,
	fields: {
		updateId: number;
		userId?: string | null;
		actorKind?: "user" | "system" | "api";
		apiKeyId?: string | null;
		createdAt?: Temporal.Instant;
	},
): DocumentAttributionRow {
	const ids = Y.createContentIdsFromUpdate(update);
	return {
		protocolId: "00000000-0000-4000-8000-0000000000aa",
		updateId: fields.updateId,
		userId: fields.userId === undefined ? ADA : fields.userId,
		apiKeyId: fields.apiKeyId ?? null,
		actorKind: fields.actorKind ?? "user",
		inserts: Y.encodeIdSet(ids.inserts),
		deletes: Y.encodeIdSet(ids.deletes),
		createdAt: fields.createdAt ?? at("2026-12-10T10:00:00Z"),
	};
}

/** A database that answers only the attribution query, with `rows`. */
function fakeDatabase(rows: DocumentAttributionRow[]): Database {
	return {
		query: {
			documentAttribution: { findMany: async () => rows },
		},
	} as unknown as Database;
}

/** A document loaded from `updates`, applied in order, as the store's `load` returns it. */
function loaded(...updates: Uint8Array[]) {
	const doc = new Y.Doc();
	for (const update of updates) Y.applyUpdate(doc, update);
	return async () => ({ doc, upToId: 0 });
}

describe("recordAttribution", () => {
	it("writes the inserted and deleted ids of the update with the connection's user", async () => {
		const writer = new Y.Doc();
		writer.clientID = 7;
		const update = edit(writer, 0, "Hello");
		const values: unknown[] = [];
		const tx = {
			insert: () => ({
				values: async (value: unknown) => {
					values.push(value);
				},
			}),
		} as unknown as Transaction;

		await recordAttribution(tx, {
			protocolId: "p",
			updateId: 3,
			userId: ADA,
			apiKeyId: null,
			actor: "user",
			update,
		});

		const [written] = values as Array<Record<string, unknown>>;
		expect(written).toMatchObject({
			protocolId: "p",
			updateId: 3,
			userId: ADA,
			actorKind: "user",
		});
		const ids = Y.createContentIdsFromUpdate(update);
		expect(written?.inserts).toEqual(Y.encodeIdSet(ids.inserts));
		expect(written?.deletes).toEqual(Y.encodeIdSet(ids.deletes));
	});
});

describe("authorMap and blame", () => {
	it("attributes each piece of text to the update that inserted it", async () => {
		const ada = new Y.Doc();
		ada.clientID = 1;
		const bob = new Y.Doc();
		bob.clientID = 2;
		const first = edit(ada, 0, "Hello");
		const sync = Y.encodeStateAsUpdate(ada);
		Y.applyUpdate(bob, sync);
		const second = edit(bob, 5, " world");

		const rows = [
			row(first, { updateId: 1, userId: ADA }),
			row(second, {
				updateId: 2,
				userId: BOB,
				createdAt: at("2026-12-10T10:05:00Z"),
			}),
		];
		const segments = await blame(
			{ database: fakeDatabase(rows), load: loaded(first, second) },
			"p",
			"t",
		);

		expect(segments).toEqual([
			{
				text: "Hello",
				author: { kind: "user", userId: ADA },
				at: at("2026-12-10T10:00:00Z"),
			},
			{
				text: " world",
				author: { kind: "user", userId: BOB },
				at: at("2026-12-10T10:05:00Z"),
			},
		]);
	});

	it("does not let a later update take ids an earlier one inserted (a resend or a reused client ID)", async () => {
		const ada = new Y.Doc();
		ada.clientID = 1;
		const original = edit(ada, 0, "Hello");
		// Bob sends the same ids again, from his own connection and under Ada's client ID.
		const resend = original;
		const rows = [
			row(original, { updateId: 1, userId: ADA }),
			row(resend, { updateId: 2, userId: BOB }),
		];
		const segments = await blame(
			{ database: fakeDatabase(rows), load: loaded(original) },
			"p",
			"t",
		);
		expect(segments.map((segment) => segment.author)).toEqual([
			{ kind: "user", userId: ADA },
		]);
	});

	it("attributes text inserted by the server to the system and text of a deleted user to no user", async () => {
		const writer = new Y.Doc();
		writer.clientID = 9;
		const system = edit(writer, 0, "auto ");
		const removed = edit(writer, 5, "gone", 0);
		const rows = [
			row(system, { updateId: 1, userId: null, actorKind: "system" }),
			row(removed, { updateId: 2, userId: null, actorKind: "user" }),
		];
		const segments = await blame(
			{ database: fakeDatabase(rows), load: loaded(system, removed) },
			"p",
			"t",
		);
		expect(segments.map((segment) => segment.author)).toEqual([
			{ kind: "system" },
			{ kind: "user", userId: null },
		]);
	});

	it("reports text no recorded update inserted as unknown, with no time", async () => {
		const writer = new Y.Doc();
		writer.clientID = 4;
		const update = edit(writer, 0, "before attribution");
		const segments = await blame(
			{ database: fakeDatabase([]), load: loaded(update) },
			"p",
			"t",
		);
		expect(segments).toEqual([
			{ text: "before attribution", author: { kind: "unknown" }, at: null },
		]);
	});

	it("returns no segments for an empty document", async () => {
		const segments = await blame(
			{ database: fakeDatabase([]), load: loaded() },
			"p",
			"t",
		);
		expect(segments).toEqual([]);
	});

	it("keeps deleted text out of the current text", async () => {
		const writer = new Y.Doc();
		writer.clientID = 5;
		const typed = edit(writer, 0, "keep drop");
		const deleted = edit(writer, 5, "", 5);
		const rows = [row(typed, { updateId: 1 }), row(deleted, { updateId: 2 })];
		const segments = await blame(
			{ database: fakeDatabase(rows), load: loaded(typed, deleted) },
			"p",
			"t",
		);
		expect(segments.map((segment) => segment.text).join("")).toBe("keep ");
	});

	it("maps no rows to an empty author map", () => {
		const map = authorMap([]);
		expect(map.inserts.clients.size).toBe(0);
	});
});

describe("the spans of a saved version", () => {
	it("records the key of an API segment and no key for any other author", () => {
		expect(
			spansOf([
				{ text: "a", author: { kind: "api", keyId: "key-1" }, at: null },
				{ text: "b", author: { kind: "user", userId: ADA }, at: null },
				{ text: "c", author: { kind: "unknown" }, at: null },
			]),
		).toEqual([
			{ length: 1, author: "api", userId: null, keyId: "key-1", at: null },
			{ length: 1, author: "user", userId: ADA, keyId: null, at: null },
			{ length: 1, author: "unknown", userId: null, keyId: null, at: null },
		]);
	});
});
