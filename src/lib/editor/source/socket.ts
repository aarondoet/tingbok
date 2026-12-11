/*
 * The browser's connection to one protocol's collaboration room (`/collab/<protocolId>`): the sync
 * handshake, the updates of this client, and the awareness (presence and cursors) of every client.
 *
 * Remote changes are applied under `REMOTE_ORIGIN`, so the document's update listener never sends
 * them back. Local edits (the editor's own origin, and the undo manager's) are sent as they happen.
 * Reconnecting is the connection UX's job (P5-10); this connection ends when it closes.
 */
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as Y from "@y/y";
import {
	applyAwarenessUpdate,
	type Awareness,
	encodeAwarenessUpdate,
	removeAwarenessStates,
} from "@y/protocols/awareness";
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

/** The origin of every change that arrives from the server. */
export const REMOTE_ORIGIN = { remote: "tingbok.collab" } as const;

export type SocketStatus = "connecting" | "open" | "closed";

/** The part of a WebSocket that the connection uses; tests pass a fake. */
export interface SocketLike {
	binaryType: string;
	readonly readyState?: number;
	send(data: Uint8Array): void;
	close(code?: number, reason?: string): void;
	onopen: ((event: unknown) => void) | null;
	onmessage: ((event: { data: unknown }) => void) | null;
	onclose: ((event: unknown) => void) | null;
}

export type ProtocolSocketOptions = {
	doc: Y.Doc;
	awareness: Awareness;
	/** The room's URL, `wss://…/collab/<protocolId>`. */
	url: string;
	/** Creates the socket; the browser's WebSocket by default. */
	open?: (url: string) => SocketLike;
	onStatus?: (status: SocketStatus) => void;
	/** A message the server refused, with its code (`read-only`, `rate-limited`, …). */
	onRefused?: (code: string) => void;
};

export type ProtocolSocket = {
	readonly status: SocketStatus;
	close(): void;
};

/** Opens the browser's WebSocket. */
export function browserSocket(url: string): SocketLike {
	return new WebSocket(url) as unknown as SocketLike;
}

/** Connects `doc` and `awareness` to the room. */
export function connectProtocol(
	options: ProtocolSocketOptions,
): ProtocolSocket {
	const { doc, awareness } = options;
	const open = options.open ?? browserSocket;
	const socket = open(options.url);
	socket.binaryType = "arraybuffer";
	let status: SocketStatus = "connecting";

	const setStatus = (next: SocketStatus) => {
		status = next;
		options.onStatus?.(next);
	};

	const send = (frame: Uint8Array) => {
		socket.send(frame);
	};

	const onUpdate = (update: Uint8Array, origin: unknown) => {
		if (origin !== REMOTE_ORIGIN && status === "open") {
			send(updateFrame(update));
		}
	};

	const onAwareness = (
		changes: { added: number[]; updated: number[]; removed: number[] },
		origin: unknown,
	) => {
		if (origin === REMOTE_ORIGIN || status !== "open") return;
		const changed = [...changes.added, ...changes.updated, ...changes.removed];
		send(awarenessFrame(encodeAwarenessUpdate(awareness, changed)));
	};

	const detach = () => {
		doc.off("update", onUpdate);
		awareness.off("update", onAwareness);
	};

	socket.onopen = () => {
		setStatus("open");
		send(step1Frame(doc));
		send(
			awarenessFrame(encodeAwarenessUpdate(awareness, [awareness.clientID])),
		);
	};

	socket.onmessage = (event) => {
		const { type, decoder } = readFrame(
			new Uint8Array(event.data as ArrayBuffer),
		);
		if (type === FRAME_SYNC) {
			const encoder = encoding.createEncoder();
			encoding.writeVarUint(encoder, FRAME_SYNC);
			readSyncMessage(decoder, encoder, doc, REMOTE_ORIGIN);
			// Only a reply that carries a sub-message is sent (the frame type alone is empty).
			if (encoding.length(encoder) > 1) send(encoding.toUint8Array(encoder));
		} else if (type === FRAME_AWARENESS) {
			applyAwarenessUpdate(
				awareness,
				decoding.readVarUint8Array(decoder),
				REMOTE_ORIGIN,
			);
		} else if (type === FRAME_ERROR) {
			options.onRefused?.(decoding.readVarString(decoder));
		} else if (type === FRAME_ACK) {
			// The server confirms a committed update; nothing waits on it yet.
		}
	};

	socket.onclose = () => {
		detach();
		// The remote cursors of a closed room are no longer true: drop them.
		removeAwarenessStates(
			awareness,
			[...awareness.getStates().keys()].filter(
				(clientId) => clientId !== awareness.clientID,
			),
			REMOTE_ORIGIN,
		);
		setStatus("closed");
	};

	doc.on("update", onUpdate);
	awareness.on("update", onAwareness);

	return {
		get status() {
			return status;
		},
		close() {
			if (status === "closed") return;
			detach();
			socket.close(1000, "client-closed");
			setStatus("closed");
		},
	};
}
