/**
 * The rooms of this instance (SPEC §6.4): one in-memory replica per protocol with open connections,
 * rebuilt from the database and holding no authority. Any instance can drop a room at any time.
 *
 * A room lives while it has peers. Updates reach it in two ways: a client's update, after its
 * append has committed (`commit`), and the updates of other instances, which the bus announces and
 * `resync` reads back from the log (idempotent, so a late or duplicate message is harmless).
 * Awareness is never stored: it is applied to the room's `Awareness` and relayed through `relay`.
 */
import * as Y from "@y/y";
import {
	applyAwarenessUpdate,
	Awareness,
	encodeAwarenessUpdate,
	removeAwarenessStates,
} from "@y/protocols/awareness";
import type { Logger } from "../log.ts";
import type { CollabStore } from "./store.ts";
import { awarenessFrame, updateFrame } from "./wire.ts";

/** A connection of a room: it receives the room's frames and remembers the awareness clients it introduced. */
export interface Peer {
	send(frame: Uint8Array): void;
	readonly clientIds: Set<number>;
}

export type Room = {
	readonly protocolId: string;
	readonly doc: Y.Doc;
	readonly awareness: Awareness;
	readonly peers: Set<Peer>;
	/** The highest update id applied; catch-up reads from here (minus an overlap). */
	watermark: number;
	/** The room's size, an upper bound (the loaded state plus every update applied since). */
	bytes: number;
	/** Serialises the catch-ups of the room, so two never interleave. */
	chain: Promise<void>;
};

/** Relays an awareness update to the other instances (the collaboration bus layer). */
export type RelayAwareness = (
	protocolId: string,
	update: Uint8Array,
) => Promise<void>;

export type RoomsDeps = {
	store: Pick<CollabStore, "load" | "readSince">;
	relay: RelayAwareness;
	log: Pick<Logger, "warn" | "error">;
};

export type Rooms = ReturnType<typeof createRooms>;

export function createRooms({ store, relay, log }: RoomsDeps) {
	const rooms = new Map<string, Room>();
	const loading = new Map<string, Promise<Room>>();

	function broadcast(room: Room, frame: Uint8Array, except?: Peer): void {
		for (const peer of room.peers) if (peer !== except) peer.send(frame);
	}

	function relayQuietly(protocolId: string, update: Uint8Array): void {
		relay(protocolId, update).catch((error: unknown) =>
			log.warn(
				{ err: error, protocolId },
				"An awareness update could not be relayed to the other instances",
			),
		);
	}

	async function loadRoom(protocolId: string): Promise<Room> {
		const { doc, upToId } = await store.load(protocolId);
		// The server holds no presence of its own: the empty local state of a new Awareness is removed.
		const awareness = new Awareness(doc);
		awareness.setLocalState(null);
		const room: Room = {
			protocolId,
			doc,
			awareness,
			peers: new Set(),
			watermark: upToId,
			bytes: Y.encodeStateAsUpdate(doc).byteLength,
			chain: Promise.resolve(),
		};
		// Remembers which awareness clients a connection introduced, so they are removed when it leaves.
		room.awareness.on("update", ({ added, updated }, origin) => {
			if (!room.peers.has(origin as Peer)) return;
			for (const id of [...added, ...updated])
				(origin as Peer).clientIds.add(id);
		});
		return room;
	}

	/** The room of `protocolId`, loaded once even when several connections ask at the same time. */
	function loadShared(protocolId: string): Promise<Room> {
		let pending = loading.get(protocolId);
		if (!pending) {
			pending = loadRoom(protocolId)
				.then((room) => {
					rooms.set(protocolId, room);
					return room;
				})
				.finally(() => loading.delete(protocolId));
			loading.set(protocolId, pending);
		}
		return pending;
	}

	/**
	 * Catches the room up with the log and sends its peers what was new. The log is read with an overlap,
	 * so most of what comes back is usually known already. Only what changes the document counts towards
	 * the room's size and is sent on: Yjs reports exactly that as the update of the transaction.
	 */
	async function catchUpNow(room: Room): Promise<void> {
		const result = await store.readSince(room.protocolId, room.watermark);
		const { updates, upToId } =
			result.kind === "reload"
				? await store.load(room.protocolId).then((loaded) => ({
						updates: [Y.encodeStateAsUpdate(loaded.doc)],
						upToId: loaded.upToId,
					}))
				: {
						updates: result.updates.map(({ update }) => update),
						upToId: result.updates.at(-1)?.id ?? 0,
					};
		const news = (update: Uint8Array) => {
			room.bytes += update.byteLength;
			broadcast(room, updateFrame(update));
		};
		room.doc.on("update", news);
		try {
			room.doc.transact(() => {
				for (const update of updates) {
					Y.applyUpdate(room.doc, update, "catch-up");
				}
			}, "catch-up");
		} finally {
			room.doc.off("update", news);
		}
		room.watermark = Math.max(room.watermark, upToId);
		if (result.kind === "reload") {
			room.bytes = Y.encodeStateAsUpdate(room.doc).byteLength;
		}
	}

	/** Catches a room up with the log, one catch-up after the other. */
	function resync(room: Room): Promise<void> {
		room.chain = room.chain
			.then(() => catchUpNow(room))
			.catch((error: unknown) =>
				log.error(
					{ err: error, protocolId: room.protocolId },
					"A collaboration room could not catch up with the log",
				),
			);
		return room.chain;
	}

	return {
		resync,
		/**
		 * Adds `peer` to the room of `protocolId`, loading the room if no connection has it yet. The
		 * peer joins in the same turn that the room is read: every call waiting on a load resumes
		 * before any peer can leave the room it loaded, so a room is never dropped between the two.
		 */
		async open(protocolId: string, peer: Peer): Promise<Room> {
			const room = rooms.get(protocolId) ?? (await loadShared(protocolId));
			room.peers.add(peer);
			return room;
		},

		/** Removes `peer`; its awareness states are removed everywhere, and an empty room is dropped. */
		leave(room: Room, peer: Peer): void {
			room.peers.delete(peer);
			if (peer.clientIds.size > 0) {
				const ids = [...peer.clientIds];
				peer.clientIds.clear();
				removeAwarenessStates(room.awareness, ids, peer);
				const update = encodeAwarenessUpdate(room.awareness, ids);
				broadcast(room, awarenessFrame(update));
				relayQuietly(room.protocolId, update);
			}
			if (room.peers.size === 0 && rooms.get(room.protocolId) === room) {
				rooms.delete(room.protocolId);
				room.awareness.destroy();
			}
		},

		/** Applies a client's update, committed as `updateId`, and sends it to the other peers. */
		commit(
			room: Room,
			update: Uint8Array,
			updateId: number,
			origin: Peer,
		): void {
			Y.applyUpdate(room.doc, update, origin);
			room.bytes += update.byteLength;
			room.watermark = Math.max(room.watermark, updateId);
			broadcast(room, updateFrame(update), origin);
		},

		/** Applies an awareness update from a peer (`origin`) or from another instance (`"bus"`). */
		awareness(room: Room, update: Uint8Array, origin: Peer | "bus"): void {
			applyAwarenessUpdate(room.awareness, update, origin);
			if (origin === "bus") {
				broadcast(room, awarenessFrame(update));
				return;
			}
			broadcast(room, awarenessFrame(update), origin);
			relayQuietly(room.protocolId, update);
		},

		/**
		 * The bus announced an update of `protocolId`'s log: the room catches up with it. A room that is
		 * still loading catches up once it has loaded, because its snapshot may predate the update.
		 */
		notify(protocolId: string): void {
			const room = rooms.get(protocolId);
			if (room) {
				void resync(room);
				return;
			}
			const pending = loading.get(protocolId);
			if (pending)
				void pending.then(
					(loaded) => resync(loaded),
					() => undefined,
				);
		},

		/** The room of `protocolId` on this instance, if it has one. */
		find(protocolId: string): Room | undefined {
			return rooms.get(protocolId);
		},

		/** Catches every room up (after a bus reconnect: messages may have been lost). */
		async resyncAll(): Promise<void> {
			await Promise.all([...rooms.values()].map((room) => resync(room)));
		},

		/** Drops every room (shutdown and tests). */
		close(): void {
			for (const room of rooms.values()) room.awareness.destroy();
			rooms.clear();
		},
	};
}
