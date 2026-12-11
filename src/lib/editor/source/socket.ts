/*
 * The browser's connection to one protocol's collaboration room (`/collab/<protocolId>`): the sync
 * handshake, the updates of this client, and the awareness (presence and cursors) of every client.
 *
 * Remote changes are applied under `REMOTE_ORIGIN`, so the document's update listener never sends
 * them back. Local edits (the editor's own origin, and the undo manager's) are sent as they happen.
 * A connection ends when it closes; reconnecting is the room's job (`../connection/room.ts`), which
 * also passes a `SaveTracker` to learn what the server has committed.
 */
import * as decoding from "lib0/decoding";
import * as Y from "@y/y";
import {
	applyAwarenessUpdate,
	type Awareness,
	encodeAwarenessUpdate,
	removeAwarenessStates,
} from "@y/protocols/awareness";
import { messageYjsSyncStep1, readSyncStep2 } from "@y/protocols/sync";
import {
	awarenessFrame,
	FRAME_ACK,
	FRAME_AWARENESS,
	FRAME_ERROR,
	FRAME_SYNC,
	isEmptyUpdate,
	readFrame,
	step1Frame,
	step2Frame,
	updateFrame,
} from "./frames.ts";
import type { SaveTracker } from "./saves.ts";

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
	/** The socket closed by the other side, with the close code (1000 when unknown). */
	onClose?: (code: number) => void;
	/** Learns what the server commits; a new connection resets it. */
	tracker?: SaveTracker;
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
	const { doc, awareness, tracker } = options;
	const open = options.open ?? browserSocket;
	const socket = open(options.url);
	socket.binaryType = "arraybuffer";
	let status: SocketStatus = "connecting";
	tracker?.reset();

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
			tracker?.sent("update");
		}
	};

	/** The answer to the server's state vector: what the server lacks. Nothing is sent when it is empty. */
	const answerStateVector = (stateVector: Uint8Array) => {
		const update = Y.encodeStateAsUpdate(doc, stateVector);
		if (isEmptyUpdate(update)) {
			tracker?.upToDate();
			return;
		}
		send(step2Frame(update));
		tracker?.sent("handshake");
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
			const sub = decoding.readVarUint(decoder);
			if (sub === messageYjsSyncStep1) {
				answerStateVector(decoding.readVarUint8Array(decoder));
			} else {
				// Step 2 and an update: the server's changes, applied without sending them back.
				readSyncStep2(decoder, doc, REMOTE_ORIGIN);
			}
		} else if (type === FRAME_AWARENESS) {
			applyAwarenessUpdate(
				awareness,
				decoding.readVarUint8Array(decoder),
				REMOTE_ORIGIN,
			);
		} else if (type === FRAME_ERROR) {
			const code = decoding.readVarString(decoder);
			// An awareness message answers with an error too, but it was never tracked as a change.
			if (code !== "awareness-too-large") tracker?.refused();
			options.onRefused?.(code);
		} else if (type === FRAME_ACK) {
			tracker?.acked();
		}
	};

	socket.onclose = (event) => {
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
		const code = (event as { code?: unknown } | undefined)?.code;
		options.onClose?.(typeof code === "number" ? code : 1006);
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
