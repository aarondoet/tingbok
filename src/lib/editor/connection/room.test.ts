import * as encoding from "lib0/encoding";
import * as Y from "@y/y";
import { Awareness } from "@y/protocols/awareness";
import { describe, expect, it, vi } from "vitest";
import {
	FRAME_ACK,
	FRAME_ERROR,
	FRAME_SYNC,
	step1Frame,
	readFrame,
} from "../source/frames.ts";
import type { SocketLike } from "../source/socket.ts";
import {
	CLOSE_ACCESS_ENDED,
	CONNECT_TIMEOUT_MS,
	CLOSE_DRAINING,
	RoomConnection,
	type RoomState,
} from "./room.ts";

/** A WebSocket that records what the room sends and lets the test deliver frames and close codes. */
class FakeSocket implements SocketLike {
	binaryType = "";
	readyState = 0;
	sent: Uint8Array[] = [];
	closes: number[] = [];
	onopen: ((event: unknown) => void) | null = null;
	onmessage: ((event: { data: unknown }) => void) | null = null;
	onclose: ((event: unknown) => void) | null = null;

	send(data: Uint8Array): void {
		this.sent.push(data);
	}

	close(code?: number): void {
		this.closes.push(code ?? 0);
	}

	deliver(frame: Uint8Array): void {
		const data = frame.buffer.slice(
			frame.byteOffset,
			frame.byteOffset + frame.byteLength,
		);
		this.onmessage?.({ data });
	}

	/** The server drops the connection with a close code. */
	drop(code: number): void {
		this.onclose?.({ code });
	}
}

function frame(write: (encoder: encoding.Encoder) => void): Uint8Array {
	const encoder = encoding.createEncoder();
	write(encoder);
	return encoding.toUint8Array(encoder);
}

const ack = () =>
	frame((encoder) => {
		encoding.writeVarUint(encoder, FRAME_ACK);
		encoding.writeVarUint(encoder, 1);
	});

const refusal = (code: string) =>
	frame((encoder) => {
		encoding.writeVarUint(encoder, FRAME_ERROR);
		encoding.writeVarString(encoder, code);
	});

/** A server whose document is empty: its state vector is what it sends on connect. */
const serverStep1 = () => step1Frame(new Y.Doc());

function setup(
	options: { readOnly?: "permission" | "locked"; random?: () => number } = {},
) {
	const doc = new Y.Doc();
	const awareness = new Awareness(doc);
	const sockets: FakeSocket[] = [];
	const scheduled: { run: () => void; ms: number; cancelled: boolean }[] = [];
	const states: RoomState[] = [];
	const room = new RoomConnection({
		doc,
		awareness,
		url: "wss://example.test/collab/1",
		readOnly: options.readOnly,
		open: () => {
			const socket = new FakeSocket();
			sockets.push(socket);
			return socket;
		},
		random: options.random ?? (() => 0.5),
		schedule: (run, ms) => {
			const entry = { run, ms, cancelled: false };
			scheduled.push(entry);
			return () => {
				entry.cancelled = true;
			};
		},
		onChange: (state) => states.push(state),
	});
	const socket = () => sockets.at(-1)!;
	/** The retries that were scheduled; the connect watchdogs are not retries. */
	const retries = () =>
		scheduled.filter((entry) => entry.ms !== CONNECT_TIMEOUT_MS);
	/** The watchdog of the newest attempt, if it is still waiting. */
	const watchdog = () =>
		scheduled.filter((entry) => entry.ms === CONNECT_TIMEOUT_MS).at(-1);
	/** Runs the retry that is waiting, if any. */
	const fire = () => {
		const pending = scheduled.filter((entry) => !entry.cancelled);
		const next = pending.at(-1);
		if (next === undefined) throw new Error("no retry is waiting");
		next.cancelled = true;
		next.run();
	};
	return {
		doc,
		room,
		sockets,
		socket,
		scheduled,
		states,
		fire,
		retries,
		watchdog,
	};
}

describe("RoomConnection", () => {
	it("connects at once and is live when the socket opens", () => {
		const { room, socket, states } = setup();
		expect(room.state).toEqual({
			status: "connecting",
			readOnly: undefined,
			unsaved: false,
			refusal: undefined,
		});
		socket().onopen?.({});
		expect(room.state.status).toBe("live");
		expect(states.at(-1)?.status).toBe("live");
	});

	it("does not tell the listener about states that did not change", () => {
		const { socket, states, doc } = setup();
		socket().onopen?.({});
		const count = states.length;
		// A remote change does not change the state: nothing is emitted.
		const remote = new Y.Doc();
		remote.get("source").insert(0, "x");
		Y.applyUpdate(doc, Y.encodeStateAsUpdate(remote));
		expect(states).toHaveLength(count);
	});

	it("retries a dropped connection after the backoff and reconnects", () => {
		const { socket, sockets, scheduled, room, fire } = setup({
			random: () => 0.5,
		});
		socket().onopen?.({});
		socket().drop(1006);
		expect(room.state.status).toBe("reconnecting");
		expect(scheduled.at(-1)?.ms).toBe(250);
		fire();
		expect(sockets).toHaveLength(2);
		expect(room.state.status).toBe("connecting");
	});

	it("grows the backoff with each failed attempt and resets it once a connection opens", () => {
		const { socket, scheduled, room, fire, sockets } = setup({
			random: () => 0.999,
		});
		socket().drop(1006);
		expect(scheduled.at(-1)?.ms).toBe(499);
		fire();
		sockets.at(-1)!.drop(1006);
		expect(scheduled.at(-1)?.ms).toBe(999);
		fire();
		sockets.at(-1)!.onopen?.({});
		expect(room.state.status).toBe("live");
		sockets.at(-1)!.drop(1006);
		expect(scheduled.at(-1)?.ms).toBe(499);
	});

	it("reconnects at once after a draining instance closes the connection", () => {
		const { socket, sockets, retries, room } = setup();
		socket().onopen?.({});
		socket().drop(CLOSE_DRAINING);
		expect(retries()).toHaveLength(0);
		expect(sockets).toHaveLength(2);
		expect(room.state.status).toBe("connecting");
	});

	it("reconnects now when the page asks, and only while a retry waits", () => {
		const { socket, sockets, room, retries } = setup();
		socket().onopen?.({});
		room.reconnectNow();
		expect(sockets).toHaveLength(1);
		socket().drop(1006);
		room.reconnectNow();
		expect(sockets).toHaveLength(2);
		expect(retries().at(-1)?.cancelled).toBe(true);
	});

	it("stops and is read-only when the access ended", () => {
		const { socket, scheduled, room, sockets } = setup();
		socket().onopen?.({});
		socket().drop(CLOSE_ACCESS_ENDED);
		expect(room.state).toEqual({
			status: "closed",
			readOnly: "access-ended",
			unsaved: false,
			refusal: undefined,
		});
		expect(scheduled.filter((entry) => !entry.cancelled)).toHaveLength(0);
		expect(sockets).toHaveLength(1);
		room.reconnectNow();
		expect(sockets).toHaveLength(1);
	});

	it("keeps the unsaved changes of a dropped connection and sends them with the next handshake", () => {
		const { doc, socket, sockets, room, fire } = setup();
		socket().onopen?.({});
		socket().drop(1006);
		doc.get("source").insert(0, "offline");
		expect(room.state.unsaved).toBe(true);
		fire();
		const next = sockets.at(-1)!;
		next.onopen?.({});
		// The server has nothing yet: the answer to its state vector carries the offline change.
		next.deliver(serverStep1());
		expect(next.sent.some((sent) => readFrame(sent).type === FRAME_SYNC)).toBe(
			true,
		);
		expect(room.state.unsaved).toBe(true);
		next.deliver(ack());
		expect(room.state.unsaved).toBe(false);
	});

	it("treats a refused read-only message as read-only for the rest of the page", () => {
		const { socket, room } = setup();
		socket().onopen?.({});
		socket().deliver(refusal("read-only"));
		expect(room.state.readOnly).toBe("refused");
	});

	it("shows a change that is too large or does not fit in the room as not saved", () => {
		const { doc, socket, room } = setup();
		socket().onopen?.({});
		// Nothing unsaved: the refusal is not shown.
		socket().deliver(refusal("too-large"));
		expect(room.state.refusal).toBeUndefined();
		doc.get("source").insert(0, "huge");
		socket().deliver(refusal("room-full"));
		expect(room.state.refusal).toBe("room-full");
		expect(room.state.unsaved).toBe(true);
	});

	it("keeps an agenda refusal as the reason, and stops the room from sending more changes", () => {
		const { doc, socket, room } = setup();
		socket().onopen?.({});
		doc.get("source").insert(0, "## Zero\n\n");
		socket().deliver(refusal("agenda-locked"));
		expect(room.state.refusal).toBe("agenda-locked");
		expect(room.state.unsaved).toBe(true);
		expect(room.state.readOnly).toBe("refused");
	});

	it("restarts the connection after a rate-limited message", () => {
		const { socket, sockets, room, retries, fire } = setup();
		socket().onopen?.({});
		socket().deliver(refusal("rate-limited"));
		expect(sockets[0]!.closes).toEqual([1000]);
		expect(room.state.status).toBe("reconnecting");
		fire();
		expect(sockets).toHaveLength(2);
		expect(retries()).toHaveLength(1);
	});

	it("gives up an attempt that does not open in time, retries it, and ignores the late socket", () => {
		const { socket, sockets, room, retries, watchdog, fire } = setup({
			random: () => 0.5,
		});
		expect(watchdog()?.ms).toBe(CONNECT_TIMEOUT_MS);
		const timedOut = watchdog()!;
		timedOut.cancelled = true;
		timedOut.run();
		// The socket wrapper closes with the normal closure code.
		expect(sockets[0]!.closes).toEqual([1000]);
		expect(room.state.status).toBe("reconnecting");
		expect(retries().at(-1)?.ms).toBe(250);
		// The socket of the given-up attempt may still answer: that must change nothing.
		socket().onopen?.({});
		expect(room.state.status).toBe("reconnecting");
		fire();
		expect(sockets).toHaveLength(2);
		expect(room.state.status).toBe("connecting");
	});

	it("ignores a refusal and a drop from the socket of an attempt that was given up", () => {
		const { sockets, room, retries, watchdog } = setup({
			random: () => 0.5,
		});
		const timedOut = watchdog()!;
		timedOut.cancelled = true;
		timedOut.run();
		const retriesBefore = retries().length;
		sockets[0]!.deliver(refusal("rate-limited"));
		sockets[0]!.drop(1006);
		expect(retries()).toHaveLength(retriesBefore);
		expect(sockets).toHaveLength(1);
		expect(room.state.status).toBe("reconnecting");
	});

	it("cancels the connect watchdog once the connection opens", () => {
		const { socket, room, watchdog } = setup();
		const pending = watchdog()!;
		socket().onopen?.({});
		expect(pending.cancelled).toBe(true);
		expect(room.state.status).toBe("live");
	});

	it("ignores refusals that do not change the room", () => {
		const { socket, room, states } = setup();
		socket().onopen?.({});
		const count = states.length;
		socket().deliver(refusal("awareness-too-large"));
		socket().deliver(refusal("some-future-code"));
		expect(states).toHaveLength(count);
		expect(room.state.readOnly).toBeUndefined();
	});

	it("gives the page's read-only state, then the end of access, the priority", () => {
		const { socket, room } = setup({ readOnly: "locked" });
		socket().onopen?.({});
		socket().deliver(refusal("read-only"));
		expect(room.state.readOnly).toBe("locked");
		room.setReadOnly("permission");
		expect(room.state.readOnly).toBe("permission");
		room.setReadOnly(undefined);
		expect(room.state.readOnly).toBe("refused");
		socket().drop(CLOSE_ACCESS_ENDED);
		expect(room.state.readOnly).toBe("access-ended");
	});

	it("starts read-only when the page says so", () => {
		const { room } = setup({ readOnly: "permission" });
		expect(room.state.readOnly).toBe("permission");
	});

	it("ends for good: no retry, no further states, and no more updates", () => {
		const { doc, socket, room, scheduled, states, sockets } = setup();
		socket().onopen?.({});
		socket().drop(1006);
		room.close();
		room.close();
		expect(scheduled.at(-1)?.cancelled).toBe(true);
		const count = states.length;
		doc.get("source").insert(0, "after close");
		expect(states).toHaveLength(count);
		room.reconnectNow();
		expect(sockets).toHaveLength(1);
	});

	it("closes a live socket when the page closes the room", () => {
		const { socket, room } = setup();
		socket().onopen?.({});
		room.close();
		expect(socket().closes).toEqual([1000]);
	});

	it("runs without a listener and with the default jitter and timer", () => {
		vi.useFakeTimers();
		try {
			const doc = new Y.Doc();
			const sockets: FakeSocket[] = [];
			const room = new RoomConnection({
				doc,
				awareness: new Awareness(doc),
				url: "wss://example.test/collab/1",
				open: () => {
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket;
				},
			});
			sockets[0]!.drop(1006);
			expect(room.state.status).toBe("reconnecting");
			vi.advanceTimersByTime(500);
			expect(sockets).toHaveLength(2);
			room.close();
		} finally {
			vi.useRealTimers();
		}
	});

	it("cancels a waiting retry with the default timer when the page closes", () => {
		vi.useFakeTimers();
		try {
			const doc = new Y.Doc();
			const sockets: FakeSocket[] = [];
			const room = new RoomConnection({
				doc,
				awareness: new Awareness(doc),
				url: "wss://example.test/collab/1",
				open: () => {
					const socket = new FakeSocket();
					sockets.push(socket);
					return socket;
				},
			});
			sockets[0]!.drop(1006);
			room.close();
			vi.advanceTimersByTime(60_000);
			expect(sockets).toHaveLength(1);
		} finally {
			vi.useRealTimers();
		}
	});
});
