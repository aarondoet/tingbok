import * as encoding from "lib0/encoding";
import * as Y from "@y/y";
import { Awareness, encodeAwarenessUpdate } from "@y/protocols/awareness";
import { describe, expect, it } from "vitest";
import { readSyncMessage } from "@y/protocols/sync";
import {
	awarenessFrame,
	FRAME_ACK,
	FRAME_AWARENESS,
	FRAME_ERROR,
	FRAME_SYNC,
	readFrame,
	step1Frame,
	updateFrame,
} from "./frames.ts";
import {
	connectProtocol,
	type SocketLike,
	type SocketStatus,
} from "./socket.ts";
import { SaveTracker } from "./saves.ts";

/** A WebSocket that records what is sent and lets the test deliver frames. */
class FakeSocket implements SocketLike {
	binaryType = "";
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

	/** Delivers one frame, as the server sends it. */
	deliver(frame: Uint8Array): void {
		const data = frame.buffer.slice(
			frame.byteOffset,
			frame.byteOffset + frame.byteLength,
		);
		this.onmessage?.({ data });
	}
}

function setup() {
	const doc = new Y.Doc();
	const awareness = new Awareness(doc);
	const sockets: FakeSocket[] = [];
	const statuses: SocketStatus[] = [];
	const refused: string[] = [];
	const connection = connectProtocol({
		doc,
		awareness,
		url: "wss://example.test/collab/1",
		open: (url) => {
			expect(url).toBe("wss://example.test/collab/1");
			const socket = new FakeSocket();
			sockets.push(socket);
			return socket;
		},
		onStatus: (status) => statuses.push(status),
		onRefused: (code) => refused.push(code),
	});
	const socket = sockets[0]!;
	return { doc, awareness, socket, connection, statuses, refused };
}

/** The frame type and the decoder after it, of a frame the client sent. */
function sentType(frame: Uint8Array | undefined) {
	return readFrame(frame!).type;
}

describe("connectProtocol", () => {
	it("opens the socket as binary and sends nothing before it is open", () => {
		const { doc, socket, statuses, connection } = setup();
		expect(socket.binaryType).toBe("arraybuffer");
		expect(connection.status).toBe("connecting");
		doc.get("source").insert(0, "early");
		expect(socket.sent).toHaveLength(0);
		expect(statuses).toEqual([]);
	});

	it("sends the state vector and its presence when the socket opens", () => {
		const { socket, statuses, connection, awareness } = setup();
		socket.onopen?.({});
		expect(connection.status).toBe("open");
		expect(statuses).toEqual(["open"]);
		expect(sentType(socket.sent[0])).toBe(FRAME_SYNC);
		expect(sentType(socket.sent[1])).toBe(FRAME_AWARENESS);
		expect(socket.sent[1]).toEqual(
			awarenessFrame(encodeAwarenessUpdate(awareness, [awareness.clientID])),
		);
	});

	it("sends a local edit as an update frame the server can apply", () => {
		const { doc, socket } = setup();
		socket.onopen?.({});
		const sentBefore = socket.sent.length;
		doc.transact(() => doc.get("source").insert(0, "typed"), "local");
		expect(socket.sent).toHaveLength(sentBefore + 1);
		const copy = new Y.Doc();
		const { decoder } = readFrame(socket.sent[sentBefore]!);
		readSyncMessage(decoder, encoding.createEncoder(), copy, "test");
		expect(copy.get("source").toString()).toBe("typed");
	});

	it("applies the server's update without sending it back", () => {
		const { doc, socket } = setup();
		socket.onopen?.({});
		const sentBefore = socket.sent.length;
		const server1 = new Y.Doc();
		server1.get("source").insert(0, "from the room");
		socket.deliver(updateFrame(Y.encodeStateAsUpdate(server1)));
		expect(doc.get("source").toString()).toBe("from the room");
		expect(socket.sent).toHaveLength(sentBefore);
	});

	it("answers the server's state vector with what the server lacks", () => {
		const { doc, socket } = setup();
		socket.onopen?.({});
		doc.get("source").insert(0, "ours");
		const serverDoc = new Y.Doc();
		const sentBefore = socket.sent.length;
		socket.deliver(step1Frame(serverDoc));
		expect(socket.sent).toHaveLength(sentBefore + 1);
		// The reply is a sync frame with the difference: applied, it gives the server our text.
		const { decoder } = readFrame(socket.sent[sentBefore]!);
		readSyncMessage(decoder, encoding.createEncoder(), serverDoc, "test");
		expect(serverDoc.get("source").toString()).toBe("ours");
	});

	it("sends no reply to a sync message that needs none", () => {
		const { doc, socket } = setup();
		socket.onopen?.({});
		const sentBefore = socket.sent.length;
		const update = Y.encodeStateAsUpdate(doc);
		socket.deliver(updateFrame(update));
		expect(socket.sent).toHaveLength(sentBefore);
	});

	it("applies the others' presence and drops it when the socket closes", () => {
		const { awareness, socket, statuses } = setup();
		socket.onopen?.({});
		const other = new Awareness(new Y.Doc());
		other.setLocalState({ user: { name: "Anna" } });
		socket.deliver(
			awarenessFrame(encodeAwarenessUpdate(other, [other.clientID])),
		);
		expect(awareness.getStates().has(other.clientID)).toBe(true);
		socket.onclose?.({});
		expect(awareness.getStates().has(other.clientID)).toBe(false);
		expect(statuses.at(-1)).toBe("closed");
	});

	it("publishes this client's presence changes once open", () => {
		const { awareness, socket } = setup();
		socket.onopen?.({});
		const sentBefore = socket.sent.length;
		awareness.setLocalStateField("user", { name: "Anna" });
		expect(socket.sent.length).toBeGreaterThan(sentBefore);
		expect(sentType(socket.sent.at(-1))).toBe(FRAME_AWARENESS);
	});

	it("does not send the presence of a remote change back", () => {
		const { awareness, socket } = setup();
		socket.onopen?.({});
		const other = new Awareness(new Y.Doc());
		other.setLocalState({ user: { name: "Ben" } });
		const sentBefore = socket.sent.length;
		socket.deliver(
			awarenessFrame(encodeAwarenessUpdate(other, [other.clientID])),
		);
		expect(awareness.getStates().has(other.clientID)).toBe(true);
		expect(socket.sent).toHaveLength(sentBefore);
	});

	it("does not send presence before the socket is open", () => {
		const { awareness, socket } = setup();
		awareness.setLocalStateField("user", { name: "Anna" });
		expect(socket.sent).toHaveLength(0);
	});

	it("reports the codes of refused messages and ignores acknowledgements", () => {
		const { socket, refused } = setup();
		socket.onopen?.({});
		const encoder = encoding.createEncoder();
		encoding.writeVarUint(encoder, FRAME_ERROR);
		encoding.writeVarString(encoder, "rate-limited");
		socket.deliver(encoding.toUint8Array(encoder));
		const ack = encoding.createEncoder();
		encoding.writeVarUint(ack, FRAME_ACK);
		encoding.writeVarUint(ack, 42);
		socket.deliver(encoding.toUint8Array(ack));
		expect(refused).toEqual(["rate-limited"]);
	});

	it("ignores a frame of an unknown type", () => {
		const { socket, refused, awareness } = setup();
		socket.onopen?.({});
		const encoder = encoding.createEncoder();
		encoding.writeVarUint(encoder, 99);
		socket.deliver(encoding.toUint8Array(encoder));
		expect(refused).toEqual([]);
		expect(awareness.getStates().size).toBeGreaterThan(0);
	});

	it("stops sending and closes the socket once when closed", () => {
		const { doc, socket, connection, statuses } = setup();
		socket.onopen?.({});
		connection.close();
		connection.close();
		expect(socket.closes).toEqual([1000]);
		expect(connection.status).toBe("closed");
		const sentBefore = socket.sent.length;
		doc.get("source").insert(0, "after close");
		expect(socket.sent).toHaveLength(sentBefore);
		expect(statuses.filter((status) => status === "closed")).toHaveLength(1);
	});

	it("works without the status and refusal callbacks", () => {
		const doc = new Y.Doc();
		const awareness = new Awareness(doc);
		let socket: FakeSocket | undefined;
		const connection = connectProtocol({
			doc,
			awareness,
			url: "wss://example.test/collab/2",
			open: () => {
				socket = new FakeSocket();
				return socket;
			},
		});
		socket!.onopen?.({});
		const encoder = encoding.createEncoder();
		encoding.writeVarUint(encoder, FRAME_ERROR);
		encoding.writeVarString(encoder, "read-only");
		socket!.deliver(encoding.toUint8Array(encoder));
		connection.close();
		expect(connection.status).toBe("closed");
	});

	it("opens the browser's WebSocket when no opener is given", () => {
		const doc = new Y.Doc();
		const connection = connectProtocol({
			doc,
			awareness: new Awareness(doc),
			url: "ws://127.0.0.1:9/collab/3",
		});
		expect(connection.status).toBe("connecting");
		connection.close();
	});
});

describe("connectProtocol and the save tracker", () => {
	function tracked(doc: Y.Doc = new Y.Doc()) {
		const awareness = new Awareness(doc);
		const sockets: FakeSocket[] = [];
		const closes: number[] = [];
		const tracker = new SaveTracker(doc);
		connectProtocol({
			doc,
			awareness,
			url: "wss://example.test/collab/1",
			tracker,
			open: () => {
				const socket = new FakeSocket();
				sockets.push(socket);
				return socket;
			},
			onClose: (code) => closes.push(code),
		});
		return { doc, tracker, socket: sockets[0]!, closes };
	}

	it("tracks a local update until the server acknowledges it", () => {
		const { doc, tracker, socket } = tracked();
		socket.onopen?.({});
		doc.get("source").insert(0, "typed");
		expect(tracker.unsaved).toBe(true);
		socket.deliver(ack());
		// The update was sent before any handshake answer, so the ack alone does not prove the save.
		expect(tracker.unsaved).toBe(true);
	});

	it("answers the server's state vector through the tracker: nothing to send means up to date", () => {
		const doc = new Y.Doc();
		doc.get("source").insert(0, "known");
		const server = new Y.Doc();
		Y.applyUpdate(server, Y.encodeStateAsUpdate(doc));
		const { tracker, socket } = tracked(doc);
		socket.onopen?.({});
		const sent = socket.sent.length;
		socket.deliver(step1Frame(server));
		expect(socket.sent).toHaveLength(sent);
		expect(tracker.unsaved).toBe(false);
	});

	it("sends the handshake answer as a tracked message and clears the unsaved state on its ack", () => {
		const { doc, tracker, socket } = tracked();
		doc.get("source").insert(0, "offline");
		socket.onopen?.({});
		socket.deliver(step1Frame(new Y.Doc()));
		expect(tracker.unsaved).toBe(true);
		socket.deliver(ack());
		expect(tracker.unsaved).toBe(false);
	});

	it("applies the server's step 2 and update messages without sending anything back", () => {
		const { doc, socket } = tracked();
		socket.onopen?.({});
		const sent = socket.sent.length;
		const server = new Y.Doc();
		server.get("source").insert(0, "step two");
		socket.deliver(
			frame((encoder) => {
				encoding.writeVarUint(encoder, FRAME_SYNC);
				encoding.writeVarUint(encoder, 1);
				encoding.writeVarUint8Array(encoder, Y.encodeStateAsUpdate(server));
			}),
		);
		expect(doc.get("source").toString()).toBe("step two");
		expect(socket.sent).toHaveLength(sent);
	});

	it("ignores a sync message of an unknown type", () => {
		const { doc, socket } = tracked();
		socket.onopen?.({});
		socket.deliver(
			frame((encoder) => {
				encoding.writeVarUint(encoder, FRAME_SYNC);
				encoding.writeVarUint(encoder, 9);
			}),
		);
		expect(doc.get("source").toString()).toBe("");
	});

	it("does not count an awareness refusal as a refused change", () => {
		const { doc, tracker, socket } = tracked();
		doc.get("source").insert(0, "x");
		socket.onopen?.({});
		socket.deliver(refusalFrame("awareness-too-large"));
		socket.deliver(step1Frame(new Y.Doc()));
		socket.deliver(ack());
		expect(tracker.unsaved).toBe(false);
	});

	it("counts a refused change, which keeps it unsaved", () => {
		const { doc, tracker, socket } = tracked();
		socket.onopen?.({});
		doc.get("source").insert(0, "too big");
		socket.deliver(refusalFrame("too-large"));
		expect(tracker.unsaved).toBe(true);
	});

	it("reports the close code of the other side, or 1006 when there is none", () => {
		const first = tracked();
		first.socket.onopen?.({});
		first.socket.onclose?.({ code: 1001 });
		expect(first.closes).toEqual([1001]);
		const second = tracked();
		second.socket.onclose?.({});
		expect(second.closes).toEqual([1006]);
	});

	it("does not report a close the client made itself", () => {
		const { socket, closes } = tracked();
		socket.onopen?.({});
		const room = connectProtocol({
			doc: new Y.Doc(),
			awareness: new Awareness(new Y.Doc()),
			url: "wss://example.test/collab/2",
			open: () => new FakeSocket(),
			onClose: () => closes.push(-1),
		});
		room.close();
		expect(closes).toEqual([]);
	});
});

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

const refusalFrame = (code: string) =>
	frame((encoder) => {
		encoding.writeVarUint(encoder, FRAME_ERROR);
		encoding.writeVarString(encoder, code);
	});
