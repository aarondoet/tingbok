import * as Y from "@y/y";
import { describe, expect, it } from "vitest";
import { SYSTEM_ORIGIN } from "#lib/syntax/edit.ts";
import { createSessionUndo, DEFAULT_CAPTURE_TIMEOUT } from "./undo.ts";

const NAME = "source";
const NETWORK = { network: true };

/** One client: a document, its session origin and its session undo manager (no merging). */
function client(clientID: number) {
	const doc = new Y.Doc();
	doc.clientID = clientID;
	const origin = { client: clientID };
	const text = doc.get(NAME) as Y.Node;
	const undo = createSessionUndo(text, origin, 0);
	const insert = (at: number, value: string) => {
		doc.transact(() => {
			text.insert(at, value);
		}, origin);
	};
	return { doc, text, undo, insert, origin };
}

/** Delivers every local update of each document to the others, as the network does. */
function connect(...docs: Y.Doc[]) {
	for (const doc of docs) {
		doc.on("update", (update: Uint8Array, origin: unknown) => {
			if (origin === NETWORK) {
				return;
			}
			for (const other of docs) {
				if (other !== doc) {
					Y.applyUpdate(other, update, NETWORK);
				}
			}
		});
	}
}

describe("createSessionUndo", () => {
	it("undoes the session's own edits and keeps a system edit", () => {
		const { doc, text, undo, insert } = client(1);
		insert(0, "a");
		doc.transact(() => {
			text.insert(1, "S");
		}, SYSTEM_ORIGIN);
		expect(text.toString()).toBe("aS");
		undo.undo();
		expect(text.toString()).toBe("S");
	});

	it("never undoes a transaction of an untracked origin", () => {
		const { doc, text, undo } = client(1);
		doc.transact(() => {
			text.insert(0, "remote");
		}, "other");
		undo.undo();
		expect(text.toString()).toBe("remote");
	});

	it("a user's undo never reverts another user's text", () => {
		const a = client(1);
		const b = client(2);
		connect(a.doc, b.doc);
		a.insert(0, "a");
		b.insert(1, "b");
		expect(a.text.toString()).toBe("ab");
		a.undo.undo();
		expect(a.text.toString()).toBe("b");
		expect(b.text.toString()).toBe("b");
		b.undo.undo();
		expect(a.text.toString()).toBe("");
		expect(b.text.toString()).toBe("");
	});

	it("merges the edits within the capture timeout into one step", () => {
		const doc = new Y.Doc();
		const text = doc.get(NAME) as Y.Node;
		const origin = {};
		const undo = createSessionUndo(text, origin, 1e9);
		doc.transact(() => text.insert(0, "a"), origin);
		doc.transact(() => text.insert(1, "b"), origin);
		undo.undo();
		expect(text.toString()).toBe("");
	});

	it("uses the default capture timeout when none is given", () => {
		const doc = new Y.Doc();
		const undo = createSessionUndo(doc.get(NAME) as Y.Node, {});
		expect(DEFAULT_CAPTURE_TIMEOUT).toBe(500);
		expect(undo.captureTimeout).toBe(DEFAULT_CAPTURE_TIMEOUT);
	});
});
