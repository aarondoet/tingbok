import { EventEmitter } from "node:events";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as Y from "@y/y";
import { Awareness, encodeAwarenessUpdate } from "@y/protocols/awareness";
import { describe, expect, it, vi } from "vitest";
import type { WebSocket } from "ws";
import { HookAbort } from "@tingbok/plugin-sdk";
import { AgendaLocked } from "./store.ts";
import { m } from "#lib/i18n/generated/messages.js";
import { Temporal } from "#lib/time/temporal.ts";
import type { CurrentGroups } from "../auth/groups.ts";
import type { Policy } from "../permissions/policy.ts";
import type { AccessDeps, ProtocolRow } from "./access.ts";
import { Connection, type ConnectionDeps, type Granted } from "./connection.ts";
import { COLLAB_LIMITS, type CollabLimits } from "./limits.ts";
import { createRooms, type Rooms } from "./rooms.ts";
import {
	ackFrame,
	CLOSE,
	errorFrame,
	FRAME_SYNC,
	updateFrame,
} from "./wire.ts";

const PROTOCOL = "0190a3f2-7c1e-7d4a-9b8e-1234567890ab";
const WITHIN = Temporal.Duration.from({ seconds: 5 });

/** A socket that records what the connection sends and closes. */
class FakeSocket extends EventEmitter {
	readonly OPEN = 1;
	readyState = 1;
	readonly sent: Uint8Array[] = [];
	readonly closes: [number, string][] = [];
	pings = 0;
	terminated = false;
	send(data: Uint8Array): void {
		this.sent.push(new Uint8Array(data));
	}
	close(code: number, reason: string): void {
		this.closes.push([code, reason]);
		this.readyState = 3;
	}
	ping(): void {
		this.pings += 1;
	}
	terminate(): void {
		this.terminated = true;
		this.readyState = 3;
		this.emit("close");
	}
}

/** A sync message of a client: its sub-message kind and body. */
function clientSync(sub: number, body: Uint8Array = new Uint8Array()): Buffer {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, FRAME_SYNC);
	encoding.writeVarUint(encoder, sub);
	encoding.writeVarUint8Array(encoder, body);
	return Buffer.from(encoding.toUint8Array(encoder));
}

/** A client's state-vector request (sync step 1) for an empty document. */
const stepOne = () => clientSync(0, Y.encodeStateVector(new Y.Doc()));

/** An awareness message of a client carrying `update`. */
function awarenessFrame(update: Uint8Array): Buffer {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, 1);
	encoding.writeVarUint8Array(encoder, update);
	return Buffer.from(encoding.toUint8Array(encoder));
}

/** Text as a client's update: a fresh document with `text` inserted. */
function textUpdate(text: string): Uint8Array {
	const doc = new Y.Doc();
	doc.get("t").insert(0, text);
	return Y.encodeStateAsUpdate(doc);
}

/** A presence update of a fresh client. */
function presence(name: string): Uint8Array {
	const awareness = new Awareness(new Y.Doc());
	awareness.setLocalState({ name });
	return encodeAwarenessUpdate(awareness, [awareness.clientID]);
}

/** Lets the connections' queued frames and their awaited checks run. */
async function settle(): Promise<void> {
	for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Options = {
	granted?: Partial<Granted>;
	budget?: boolean;
	appendError?: Error;
	clock?: () => number;
	heartbeatMs?: number;
	limits?: CollabLimits;
	protocol?: ProtocolRow | undefined;
	/** Whether the policy lets the user edit the protocol (reading is always granted). */
	editable?: boolean;
	/** Whether the user may change a locked agenda (`core:protocol.agenda.override`). */
	override?: boolean;
};

/**
 * A world with one room store and policy. Every `attach` makes a connection in that world; the
 * policy grants what the connections were given (`can` answers `true`) unless a test changes it.
 */
function world(options: Options = {}) {
	const store = {
		load: vi.fn(async () => ({ doc: new Y.Doc(), upToId: 0 })),
		readSince: vi.fn(async () => ({ kind: "updates" as const, updates: [] })),
		append: vi.fn(async () => {
			if (options.appendError) throw options.appendError;
			return 7;
		}),
	};
	const log = { warn: vi.fn(), error: vi.fn() };
	const relay = vi.fn(async () => undefined);
	const rooms: Rooms = createRooms({ store, relay, log });
	const current = vi.fn<
		(userId: string, within?: Temporal.Duration) => Promise<CurrentGroups>
	>(async () => ({ kind: "groups", groups: new Set() }));
	const can = vi.fn((...args: unknown[]) =>
		args[1] === "core:protocol.agenda.override"
			? (options.override ?? false)
			: args[1] !== "core:protocol.edit" || (options.editable ?? true),
	);
	const protocol: ProtocolRow | undefined =
		"protocol" in options
			? options.protocol
			: { id: PROTOCOL, typeId: "t", status: "draft" };
	const access: AccessDeps = {
		groups: { current },
		loadProtocol: vi.fn(async () => protocol),
		loadPolicy: vi.fn(async () => ({ can }) as unknown as Policy),
	};
	const ended = vi.fn();
	const deps: Omit<ConnectionDeps, "onEnded"> = {
		rooms,
		store,
		access,
		consumeBudget: vi.fn(async () => options.budget ?? true),
		clock: options.clock ?? (() => 0),
		heartbeatMs: options.heartbeatMs ?? 1_000_000,
		heartbeatWithin: WITHIN,
		limits: options.limits ?? COLLAB_LIMITS,
		log,
	};

	/** Connects a socket: the connection joins the room and starts, as after an upgrade. */
	async function attach(granted: Partial<Granted> = {}) {
		const socket = new FakeSocket();
		const connection = new Connection(
			socket as unknown as WebSocket,
			"user-1",
			PROTOCOL,
			{
				kind: "granted",
				read: true,
				write: true,
				published: false,
				overrideAgenda: false,
				actor: { kind: "user", id: "user-1", groups: new Set() },
				ref: { kind: "protocol", id: PROTOCOL, typeId: "t", published: false },
				...granted,
			},
			{ ...deps, onEnded: ended },
		);
		const room = await rooms.open(PROTOCOL, connection);
		connection.start(room);
		return { socket, connection, room };
	}

	return {
		attach,
		store,
		rooms,
		log,
		relay,
		current,
		can,
		ended,
		deps,
		options,
	};
}

describe("a collaboration connection", () => {
	it("sends the room's state, then the presence already in it, when it starts", async () => {
		const w = world();
		const first = await w.attach();
		expect(first.socket.sent.length).toBe(1);
		w.rooms.awareness(first.room, presence("Grace"), "bus");
		const second = await w.attach();
		expect(second.socket.sent.length).toBe(2);
		const [state, awareness] = second.socket.sent.map((f) =>
			decoding.createDecoder(f),
		);
		expect(decoding.readVarUint(state!)).toBe(FRAME_SYNC);
		expect(decoding.readVarUint(awareness!)).toBe(1);
	});

	it("answers a client's sync step 1 with the missing updates", async () => {
		const w = world();
		const { socket } = await w.attach();
		socket.sent.length = 0;
		socket.emit("message", stepOne(), true);
		await settle();
		const reply = decoding.createDecoder(socket.sent[0]!);
		expect(decoding.readVarUint(reply)).toBe(FRAME_SYNC);
		expect(decoding.readVarUint(reply)).toBe(1);
		const doc = new Y.Doc();
		Y.applyUpdate(doc, decoding.readVarUint8Array(reply));
		expect(doc.get("t").toString()).toBe("");
	});

	it("commits a client's update, acknowledges it and sends it to the other peers", async () => {
		const w = world();
		const writer = await w.attach();
		const reader = await w.attach();
		const update = textUpdate("hi");
		writer.socket.emit("message", clientSync(2, update), true);
		await settle();
		expect(w.store.append).toHaveBeenCalledWith(
			PROTOCOL,
			update,
			{ kind: "user", userId: "user-1" },
			"enforce",
		);
		expect(writer.room.doc.get("t").toString()).toBe("hi");
		expect(writer.socket.sent).toContainEqual(ackFrame(7));
		expect(reader.socket.sent).toContainEqual(updateFrame(update));
		expect(writer.socket.sent).not.toContainEqual(updateFrame(update));
	});

	it("takes a step 2 message as an update", async () => {
		const w = world();
		const { socket } = await w.attach();
		socket.emit("message", clientSync(1, textUpdate("two")), true);
		await settle();
		expect(w.store.append).toHaveBeenCalledTimes(1);
	});

	it("takes an empty step 2 message from a reader as nothing to store or refuse", async () => {
		const w = world({ editable: false });
		const { socket } = await w.attach();
		socket.emit(
			"message",
			clientSync(1, Y.encodeStateAsUpdate(new Y.Doc())),
			true,
		);
		await settle();
		expect(w.store.append).not.toHaveBeenCalled();
		expect(socket.sent).not.toContainEqual(errorFrame("read-only"));
	});

	it("refuses an update from a connection that may not write", async () => {
		const w = world({ editable: false });
		const { socket } = await w.attach();
		socket.emit("message", clientSync(2, textUpdate("x")), true);
		await settle();
		expect(w.store.append).not.toHaveBeenCalled();
		expect(socket.sent).toContainEqual(errorFrame("read-only"));
	});

	it("refuses an update that a document.before-store handler vetoed, and keeps the connection", async () => {
		const w = world({ appendError: new HookAbort(m.error_code_hook_aborted) });
		const { socket } = await w.attach();
		socket.emit("message", clientSync(2, textUpdate("x")), true);
		await settle();
		expect(socket.sent).toContainEqual(errorFrame("vetoed"));
		expect(socket.sent).not.toContainEqual(ackFrame(7));
		expect(socket.closes).toEqual([]);
	});

	it("audits a user's change to a locked agenda instead of refusing it when the user may override the lock", async () => {
		const w = world({ override: true });
		const { socket } = await w.attach();
		socket.emit("message", clientSync(2, textUpdate("b")), true);
		await settle();
		expect(w.store.append).toHaveBeenCalledWith(
			PROTOCOL,
			expect.anything(),
			{ kind: "user", userId: "user-1" },
			"audit",
		);
	});

	it("refuses a structural change to a locked agenda with agenda-locked, and keeps the connection", async () => {
		const w = world({ appendError: new AgendaLocked() });
		const { socket } = await w.attach();
		socket.emit("message", clientSync(2, textUpdate("x")), true);
		await settle();
		expect(socket.sent).toContainEqual(errorFrame("agenda-locked"));
		expect(socket.sent).not.toContainEqual(ackFrame(7));
		expect(socket.closes).toEqual([]);
	});

	it("refuses an update larger than the limit", async () => {
		const w = world({ limits: { ...COLLAB_LIMITS, maxUpdateBytes: 4 } });
		const { socket } = await w.attach();
		socket.emit("message", clientSync(2, textUpdate("too big")), true);
		await settle();
		expect(socket.sent).toContainEqual(errorFrame("too-large"));
		expect(w.store.append).not.toHaveBeenCalled();
	});

	it("refuses an update that would make the room too large", async () => {
		const w = world({ limits: { ...COLLAB_LIMITS, maxRoomBytes: 10 } });
		const { socket } = await w.attach();
		socket.emit(
			"message",
			clientSync(2, textUpdate("a long enough text")),
			true,
		);
		await settle();
		expect(socket.sent).toContainEqual(errorFrame("room-full"));
	});

	it("ends the connection with an internal error when the append fails", async () => {
		const w = world({ appendError: new Error("disk full") });
		const { socket } = await w.attach();
		socket.emit("message", clientSync(2, textUpdate("x")), true);
		await settle();
		expect(socket.closes).toEqual([[CLOSE.failure, "internal"]]);
		expect(w.log.error).toHaveBeenCalled();
	});

	it("refuses messages over the local rate, and counts them per second", async () => {
		let now = 1_000;
		const w = world({
			clock: () => now,
			limits: { ...COLLAB_LIMITS, messagesPerSecond: 2 },
		});
		const { socket } = await w.attach();
		socket.sent.length = 0;
		for (let i = 0; i < 3; i++) socket.emit("message", stepOne(), true);
		await settle();
		expect(socket.sent.filter((f) => f[0] !== FRAME_SYNC)).toEqual([
			errorFrame("rate-limited"),
		]);
		now += 1_000;
		socket.sent.length = 0;
		socket.emit("message", stepOne(), true);
		await settle();
		expect(socket.sent.length).toBe(1);
	});

	it("refuses a message the user's shared budget has no room for", async () => {
		const w = world({ budget: false });
		const { socket } = await w.attach();
		socket.emit("message", clientSync(2, textUpdate("x")), true);
		await settle();
		expect(socket.sent).toContainEqual(errorFrame("rate-limited"));
		expect(w.store.append).not.toHaveBeenCalled();
	});

	it("closes when the user's sessions have ended", async () => {
		const w = world();
		const { socket } = await w.attach();
		w.current.mockResolvedValue({ kind: "ended", reason: "rejected" });
		socket.emit("message", stepOne(), true);
		await settle();
		expect(socket.closes).toEqual([[CLOSE.policy, "session-ended"]]);
		expect(w.ended).toHaveBeenCalled();
	});

	it("closes when the protocol has gone", async () => {
		const w = world({ protocol: undefined });
		const { socket } = await w.attach();
		socket.emit("message", stepOne(), true);
		await settle();
		expect(socket.closes).toEqual([[CLOSE.policy, "protocol-gone"]]);
	});

	it("closes when the user may no longer read the protocol", async () => {
		const w = world();
		const { socket } = await w.attach();
		w.can.mockReturnValue(false);
		socket.emit("message", stepOne(), true);
		await settle();
		expect(socket.closes).toEqual([[CLOSE.policy, "access-revoked"]]);
	});

	it("refuses a frame it does not know, and a sync message it does not know", async () => {
		const w = world();
		const unknown = await w.attach();
		unknown.socket.emit("message", Buffer.from([9]), true);
		await settle();
		expect(unknown.socket.closes).toEqual([[CLOSE.protocol, "unknown-frame"]]);

		const sub = await w.attach();
		sub.socket.emit("message", clientSync(7), true);
		await settle();
		expect(sub.socket.closes).toEqual([
			[CLOSE.protocol, "unknown-sync-message"],
		]);
	});

	it("closes a frame that is not binary", async () => {
		const w = world();
		const { socket } = await w.attach();
		socket.emit("message", Buffer.from("text"), false);
		expect(socket.closes).toEqual([[CLOSE.binary, "binary-frames-only"]]);
	});

	it("reads a frame that arrives in parts, or as an array buffer", async () => {
		const w = world();
		const parts = await w.attach();
		const frame = clientSync(2, textUpdate("parts"));
		parts.socket.emit(
			"message",
			[frame.subarray(0, 3), frame.subarray(3)],
			true,
		);
		await settle();
		expect(w.store.append).toHaveBeenCalledTimes(1);

		const plain = await w.attach();
		const bytes = clientSync(2, textUpdate("buffer"));
		plain.socket.emit(
			"message",
			bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
			true,
		);
		await settle();
		expect(w.store.append).toHaveBeenCalledTimes(2);
	});

	it("ignores frames once it has ended", async () => {
		const w = world();
		const { socket, connection } = await w.attach();
		connection.close(CLOSE.normal, "done");
		socket.emit("message", clientSync(2, textUpdate("late")), true);
		await settle();
		expect(w.store.append).not.toHaveBeenCalled();
		connection.close(CLOSE.normal, "again");
		expect(socket.closes).toEqual([[CLOSE.normal, "done"]]);
	});

	it("forwards awareness at most twice a second, and only the newest of a burst", async () => {
		let now = 0;
		const w = world({ clock: () => now });
		const sender = await w.attach();
		const reader = await w.attach();
		const before = reader.socket.sent.length;
		sender.socket.emit("message", awarenessFrame(presence("a")), true);
		await settle();
		now = 100;
		sender.socket.emit("message", awarenessFrame(presence("b")), true);
		sender.socket.emit("message", awarenessFrame(presence("c")), true);
		await settle();
		expect(reader.socket.sent.length).toBe(before + 1);
		await pause(450);
		expect(reader.socket.sent.length).toBe(before + 2);
		expect(w.relay).toHaveBeenCalledTimes(2);
	});

	it("drops a pending awareness update when the connection ends", async () => {
		let now = 0;
		const w = world({ clock: () => now });
		const sender = await w.attach();
		const reader = await w.attach();
		sender.socket.emit("message", awarenessFrame(presence("a")), true);
		await settle();
		now = 100;
		sender.socket.emit("message", awarenessFrame(presence("b")), true);
		await settle();
		const sent = reader.socket.sent.length;
		sender.connection.close(CLOSE.normal, "left");
		await pause(450);
		// Only the removal of the sender's presence arrives: the pending update "b" is dropped.
		expect(reader.socket.sent.length).toBe(sent + 1);
	});

	it("refuses an awareness update larger than the limit", async () => {
		const w = world({ limits: { ...COLLAB_LIMITS, maxAwarenessBytes: 2 } });
		const { socket } = await w.attach();
		socket.emit("message", awarenessFrame(presence("big")), true);
		await settle();
		expect(socket.sent).toContainEqual(errorFrame("awareness-too-large"));
	});

	it("sends nothing to a socket that is no longer open", async () => {
		const w = world();
		const writer = await w.attach();
		const reader = await w.attach();
		reader.socket.sent.length = 0;
		reader.socket.readyState = 3;
		writer.socket.emit("message", clientSync(2, textUpdate("gone")), true);
		await settle();
		expect(reader.socket.sent).toEqual([]);
	});

	it("logs a failure of its socket and keeps the connection", async () => {
		const w = world();
		const { socket } = await w.attach();
		socket.emit("error", new Error("reset"));
		expect(w.log.warn).toHaveBeenCalled();
		expect(socket.closes).toEqual([]);
	});

	it("pings on each heartbeat and terminates a connection that does not answer", async () => {
		const w = world({ heartbeatMs: 10 });
		const { socket } = await w.attach();
		await pause(35);
		expect(socket.pings).toBeGreaterThanOrEqual(1);
		expect(socket.terminated).toBe(true);
		expect(w.ended).toHaveBeenCalled();
		expect(w.current).toHaveBeenCalledWith("user-1", WITHIN);
	});

	it("keeps a connection that answers its pings", async () => {
		const w = world({ heartbeatMs: 10 });
		const { socket, connection } = await w.attach();
		let answering = true;
		const answer = (): void => {
			if (!answering) return;
			socket.emit("pong");
			setTimeout(answer, 5);
		};
		answer();
		await pause(60);
		answering = false;
		expect(socket.terminated).toBe(false);
		connection.drain();
	});

	it("ends the connection when a heartbeat finds the access gone", async () => {
		const w = world({ heartbeatMs: 10 });
		const { socket } = await w.attach();
		w.current.mockResolvedValue({ kind: "ended", reason: "expired" });
		socket.emit("pong");
		await pause(25);
		expect(socket.closes).toEqual([[CLOSE.policy, "session-ended"]]);
	});

	it("closes internally when a heartbeat fails", async () => {
		const w = world({ heartbeatMs: 10 });
		const { socket } = await w.attach();
		w.current.mockRejectedValue(new Error("provider exploded"));
		socket.emit("pong");
		await pause(25);
		expect(socket.closes).toEqual([[CLOSE.failure, "internal"]]);
		expect(w.log.error).toHaveBeenCalled();
	});

	it("schedules no heartbeat for a connection that ended during one", async () => {
		const w = world({ heartbeatMs: 10 });
		const { socket, connection } = await w.attach();
		w.current.mockImplementation(async () => {
			connection.close(CLOSE.normal, "during");
			return { kind: "groups", groups: new Set() };
		});
		socket.emit("pong");
		await pause(25);
		expect(w.current).toHaveBeenCalledTimes(1);
	});

	it("re-checks the access on demand and ends the connection when it is gone", async () => {
		const w = world();
		const { socket, connection } = await w.attach();
		w.can.mockReturnValue(false);
		await connection.recheck();
		expect(socket.closes).toEqual([[CLOSE.policy, "access-revoked"]]);
	});

	it("ends once, when the socket reports its close after the connection has ended", async () => {
		const w = world();
		const { socket, connection } = await w.attach();
		connection.close(CLOSE.normal, "done");
		socket.emit("close");
		expect(w.ended).toHaveBeenCalledTimes(1);
	});

	it("drains the connection with the going-away code", async () => {
		const w = world();
		const { socket, connection } = await w.attach();
		connection.drain();
		expect(socket.closes).toEqual([[CLOSE.draining, "draining"]]);
	});

	it("leaves the room at once when it ended before it joined", async () => {
		const w = world();
		const socket = new FakeSocket();
		const connection = new Connection(
			socket as unknown as WebSocket,
			"user-1",
			PROTOCOL,
			{
				kind: "granted",
				read: true,
				write: true,
				published: false,
				overrideAgenda: false,
				actor: { kind: "user", id: "user-1", groups: new Set() },
				ref: { kind: "protocol", id: PROTOCOL, typeId: "t", published: false },
			},
			{ ...w.deps, onEnded: w.ended },
		);
		const room = await w.rooms.open(PROTOCOL, connection);
		connection.close(CLOSE.normal, "early");
		connection.start(room);
		expect(room.peers.size).toBe(0);
	});
});
