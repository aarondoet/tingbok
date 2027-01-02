import * as Y from "@y/y";
import { Awareness, encodeAwarenessUpdate } from "@y/protocols/awareness";
import { describe, expect, it, vi } from "vitest";
import type { CatchUp } from "./store.ts";
import { createRooms, type Peer } from "./rooms.ts";
import { updateFrame } from "./wire.ts";

class FakePeer implements Peer {
	readonly frames: Uint8Array[] = [];
	readonly clientIds = new Set<number>();
	send(frame: Uint8Array): void {
		this.frames.push(frame);
	}
}

/** An update that inserts `text` into the document `t`, as a fresh client writes it. */
function textUpdate(text: string): Uint8Array {
	const doc = new Y.Doc();
	doc.get("t").insert(0, text);
	return Y.encodeStateAsUpdate(doc);
}

function setup({
	load = async () => ({ doc: new Y.Doc(), upToId: 0 }),
	readSince = async (): Promise<CatchUp> => ({ kind: "updates", updates: [] }),
	relay = vi.fn(async () => undefined),
} = {}) {
	const store = { load: vi.fn(load), readSince: vi.fn(readSince) };
	const log = { warn: vi.fn(), error: vi.fn() };
	const rooms = createRooms({ store, relay, log });
	return { rooms, store, relay, log };
}

const PROTOCOL = "p-1";

describe("the rooms of an instance", () => {
	it("loads a room once for connections that open it at the same time", async () => {
		const { rooms, store } = setup();
		const a = new FakePeer();
		const b = new FakePeer();
		const [roomA, roomB] = await Promise.all([
			rooms.open(PROTOCOL, a),
			rooms.open(PROTOCOL, b),
		]);
		expect(roomA).toBe(roomB);
		expect(store.load).toHaveBeenCalledTimes(1);
		expect(roomA.peers).toEqual(new Set([a, b]));
		expect(rooms.find(PROTOCOL)).toBe(roomA);
	});

	it("catches an open room up when the bus announces an update", async () => {
		const { rooms, store } = setup({
			readSince: async () => ({
				kind: "updates",
				updates: [{ id: 1, update: textUpdate("announced") }],
			}),
		});
		const room = await rooms.open(PROTOCOL, new FakePeer());
		rooms.notify(PROTOCOL);
		await flush();
		expect(store.readSince).toHaveBeenCalledWith(PROTOCOL, 0);
		expect(room.doc.get("t").toString()).toBe("announced");
	});

	it("catches a room up that is still loading, once it has loaded: its snapshot may predate the update", async () => {
		let finishLoad!: (loaded: { doc: Y.Doc; upToId: number }) => void;
		const { rooms, store } = setup({
			load: () => new Promise((resolve) => (finishLoad = resolve)),
			readSince: async () => ({
				kind: "updates",
				updates: [{ id: 2, update: textUpdate("announced") }],
			}),
		});
		const opening = rooms.open(PROTOCOL, new FakePeer());
		rooms.notify(PROTOCOL);
		expect(store.readSince).not.toHaveBeenCalled();
		finishLoad({ doc: new Y.Doc(), upToId: 1 });
		const room = await opening;
		await flush();
		expect(store.readSince).toHaveBeenCalledWith(PROTOCOL, 1);
		expect(room.doc.get("t").toString()).toBe("announced");
	});

	it("ignores an announced update for a room whose load fails, and for a protocol without a room", async () => {
		let failLoad!: (error: Error) => void;
		const { rooms, store } = setup({
			load: () => new Promise((_, reject) => (failLoad = reject)),
		});
		const opening = rooms.open(PROTOCOL, new FakePeer()).catch(() => undefined);
		rooms.notify(PROTOCOL);
		rooms.notify("unknown");
		failLoad(new Error("database is down"));
		await opening;
		await flush();
		expect(store.readSince).not.toHaveBeenCalled();
	});

	it("joins an open room without loading it again", async () => {
		const { rooms, store } = setup();
		const room = await rooms.open(PROTOCOL, new FakePeer());
		expect(await rooms.open(PROTOCOL, new FakePeer())).toBe(room);
		expect(store.load).toHaveBeenCalledTimes(1);
	});

	it("starts from the state and watermark of the log", async () => {
		const doc = new Y.Doc();
		doc.get("t").insert(0, "stored");
		const { rooms } = setup({
			load: async () => ({ doc, upToId: 12 }),
		});
		const room = await rooms.open(PROTOCOL, new FakePeer());
		expect(room.watermark).toBe(12);
		expect(room.bytes).toBe(Y.encodeStateAsUpdate(doc).byteLength);
	});

	it("fails to open a room the log cannot load, and loads it again later", async () => {
		let attempts = 0;
		const { rooms } = setup({
			load: async () => {
				attempts += 1;
				if (attempts === 1) throw new Error("database down");
				return { doc: new Y.Doc(), upToId: 0 };
			},
		});
		await expect(rooms.open(PROTOCOL, new FakePeer())).rejects.toThrow(
			"database down",
		);
		expect(rooms.find(PROTOCOL)).toBeUndefined();
		expect(await rooms.open(PROTOCOL, new FakePeer())).toBeDefined();
	});

	it("drops the room with its last peer and loads it again when it is needed", async () => {
		const { rooms, store } = setup();
		const peer = new FakePeer();
		const room = await rooms.open(PROTOCOL, peer);
		rooms.leave(room, peer);
		expect(rooms.find(PROTOCOL)).toBeUndefined();
		await rooms.open(PROTOCOL, new FakePeer());
		expect(store.load).toHaveBeenCalledTimes(2);
	});

	it("keeps a room while other peers are in it", async () => {
		const { rooms } = setup();
		const a = new FakePeer();
		const b = new FakePeer();
		const room = await rooms.open(PROTOCOL, a);
		await rooms.open(PROTOCOL, b);
		rooms.leave(room, a);
		expect(rooms.find(PROTOCOL)).toBe(room);
	});

	it("applies a committed update, acknowledges nothing itself and sends it to the other peers", async () => {
		const { rooms } = setup();
		const a = new FakePeer();
		const b = new FakePeer();
		const room = await rooms.open(PROTOCOL, a);
		await rooms.open(PROTOCOL, b);
		const update = textUpdate("hi");
		const before = room.bytes;
		rooms.commit(room, update, 5, a);
		expect(room.doc.get("t").toString()).toBe("hi");
		expect(room.watermark).toBe(5);
		expect(room.bytes).toBe(before + update.byteLength);
		expect(a.frames).toEqual([]);
		expect(b.frames).toEqual([updateFrame(update)]);
	});

	it("keeps the watermark at the highest id it has applied", async () => {
		const { rooms } = setup();
		const peer = new FakePeer();
		const room = await rooms.open(PROTOCOL, peer);
		rooms.commit(room, textUpdate("a"), 9, peer);
		rooms.commit(room, textUpdate("b"), 4, peer);
		expect(room.watermark).toBe(9);
	});

	it("applies an awareness update from a peer, sends it on and relays it", async () => {
		const { rooms, relay } = setup();
		const a = new FakePeer();
		const b = new FakePeer();
		const room = await rooms.open(PROTOCOL, a);
		await rooms.open(PROTOCOL, b);
		const { update, clientId } = presence("Ada");
		rooms.awareness(room, update, a);
		expect(room.awareness.getStates().has(clientId)).toBe(true);
		expect(a.clientIds.has(clientId)).toBe(true);
		expect(b.frames.length).toBe(1);
		expect(a.frames).toEqual([]);
		expect(relay).toHaveBeenCalledWith(PROTOCOL, update);
	});

	it("sends an awareness update from another instance to every peer, without relaying it again", async () => {
		const { rooms, relay } = setup();
		const a = new FakePeer();
		const room = await rooms.open(PROTOCOL, a);
		const { update, clientId } = presence("Grace");
		rooms.awareness(room, update, "bus");
		expect(room.awareness.getStates().has(clientId)).toBe(true);
		expect(a.clientIds.size).toBe(0);
		expect(a.frames.length).toBe(1);
		expect(relay).not.toHaveBeenCalled();
	});

	it("logs an awareness update that could not be relayed and keeps going", async () => {
		const relay = vi.fn(async () => {
			throw new Error("payload too large");
		});
		const { rooms, log } = setup({ relay });
		const peer = new FakePeer();
		const room = await rooms.open(PROTOCOL, peer);
		rooms.awareness(room, presence("Ada").update, peer);
		await flush();
		expect(log.warn).toHaveBeenCalledWith(
			expect.objectContaining({ protocolId: PROTOCOL }),
			expect.any(String),
		);
	});

	it("removes the awareness states of a leaving peer everywhere", async () => {
		const { rooms, relay } = setup();
		const a = new FakePeer();
		const b = new FakePeer();
		const room = await rooms.open(PROTOCOL, a);
		await rooms.open(PROTOCOL, b);
		const { update, clientId } = presence("Ada");
		rooms.awareness(room, update, a);
		b.frames.length = 0;
		relay.mockClear();
		rooms.leave(room, a);
		expect(room.awareness.getStates().has(clientId)).toBe(false);
		expect(a.clientIds.size).toBe(0);
		expect(b.frames.length).toBe(1);
		expect(relay).toHaveBeenCalledTimes(1);
	});

	it("catches up with the updates the log has above the watermark", async () => {
		const first = textUpdate("one");
		const second = textUpdate("two");
		const { rooms } = setup({
			readSince: async () => ({
				kind: "updates",
				updates: [
					{ id: 3, update: first },
					{ id: 4, update: second },
				],
			}),
		});
		const peer = new FakePeer();
		const room = await rooms.open(PROTOCOL, peer);
		const before = room.bytes;
		await rooms.resync(room);
		expect(room.watermark).toBe(4);
		// One update for both: what the peers get is what counts towards the size.
		expect(peer.frames).toHaveLength(1);
		expect(room.bytes).toBeGreaterThan(before + first.byteLength);
		expect(room.bytes).toBeLessThanOrEqual(
			before + first.byteLength + second.byteLength,
		);
		expect(room.doc.get("t").toString()).toContain("one");
	});

	it("counts an update that it reads again only once, also after a deletion", async () => {
		const writer = new Y.Doc();
		const log: { id: number; update: Uint8Array }[] = [];
		writer.on("update", (update: Uint8Array) =>
			log.push({ id: log.length + 1, update }),
		);
		writer.get("t").insert(0, "a long document ".repeat(1000));
		writer.get("t").delete(0, 2);
		const { rooms } = setup({
			readSince: async () => ({ kind: "updates", updates: [...log] }),
		});
		const peer = new FakePeer();
		const room = await rooms.open(PROTOCOL, peer);
		await rooms.resync(room);
		const loaded = room.bytes;

		for (let typed = 0; typed < 20; typed++) {
			writer.get("t").insert(0, "x");
			await rooms.resync(room);
		}
		expect(room.doc.get("t").toString()).toBe(writer.get("t").toString());
		expect(room.bytes - loaded).toBeLessThan(20 * 50);
		// Each keystroke alone is sent on, not the document again.
		expect(peer.frames).toHaveLength(21);
		expect(peer.frames.at(-1)!.byteLength).toBeLessThan(50);
	});

	it("sends nothing when the catch-up changes nothing", async () => {
		const update = textUpdate("same");
		const doc = new Y.Doc();
		Y.applyUpdate(doc, update);
		const { rooms } = setup({
			load: async () => ({ doc, upToId: 1 }),
			readSince: async () => ({
				kind: "updates",
				updates: [{ id: 1, update }],
			}),
		});
		const peer = new FakePeer();
		const room = await rooms.open(PROTOCOL, peer);
		await rooms.resync(room);
		expect(peer.frames).toEqual([]);
	});

	it("reloads the room when compaction has merged what it still needed", async () => {
		const merged = new Y.Doc();
		merged.get("t").insert(0, "merged");
		let loads = 0;
		const { rooms } = setup({
			load: async () => {
				loads += 1;
				return loads === 1
					? { doc: new Y.Doc(), upToId: 0 }
					: { doc: merged, upToId: 30 };
			},
			readSince: async () => ({ kind: "reload" }),
		});
		const peer = new FakePeer();
		const room = await rooms.open(PROTOCOL, peer);
		await rooms.resync(room);
		expect(room.doc.get("t").toString()).toBe("merged");
		expect(room.watermark).toBe(30);
		expect(room.bytes).toBe(Y.encodeStateAsUpdate(room.doc).byteLength);
		expect(peer.frames.length).toBe(1);
	});

	it("logs a failed catch-up and runs the next one", async () => {
		let calls = 0;
		const { rooms, log } = setup({
			readSince: async () => {
				calls += 1;
				if (calls === 1) throw new Error("connection lost");
				return { kind: "updates", updates: [] };
			},
		});
		const room = await rooms.open(PROTOCOL, new FakePeer());
		await rooms.resync(room);
		await rooms.resync(room);
		expect(log.error).toHaveBeenCalledTimes(1);
		expect(calls).toBe(2);
	});

	it("catches every room up when the bus resyncs", async () => {
		const { rooms, store } = setup();
		await rooms.open("p-1", new FakePeer());
		await rooms.open("p-2", new FakePeer());
		await rooms.resyncAll();
		expect(store.readSince).toHaveBeenCalledTimes(2);
	});

	it("destroys every room on close", async () => {
		const { rooms } = setup();
		const room = await rooms.open(PROTOCOL, new FakePeer());
		const destroy = vi.spyOn(room.awareness, "destroy");
		rooms.close();
		expect(destroy).toHaveBeenCalled();
		expect(rooms.find(PROTOCOL)).toBeUndefined();
	});
});

/** A presence update of a fresh client named `name`. */
function presence(name: string): { update: Uint8Array; clientId: number } {
	const awareness = new Awareness(new Y.Doc());
	awareness.setLocalState({ name });
	return {
		update: encodeAwarenessUpdate(awareness, [awareness.clientID]),
		clientId: awareness.clientID,
	};
}

/** Lets pending promise callbacks run. */
async function flush(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}
