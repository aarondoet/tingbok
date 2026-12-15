/**
 * The wire format of the collaboration socket (SPEC §6.6). Every frame is one binary WebSocket
 * message that starts with a message type (lib0 varuint):
 *
 * - client → server `0` (sync): a Yjs sync sub-message (`@y/protocols/sync`): step 1, step 2 or update.
 * - client → server `1` (awareness): one awareness update (`@y/protocols/awareness`).
 * - server → client `0` and `1`: the same messages, relayed or answered.
 * - server → client `2` (error): a refused message, with a code from `ERROR_CODES`.
 * - server → client `3` (ack): an update was committed; its database id. Acks follow the client's
 *   updates in order, because one connection's messages are processed one after the other.
 *
 * Close codes: `1000` normal, `1001` the instance is draining (reconnect elsewhere), `1002` a
 * protocol error, `1003` a non-binary frame, `1008` access ended (with a reason), `1011` a failure
 * on the server.
 */
import * as encoding from "lib0/encoding";
import * as Y from "@y/y";
import { writeSyncStep1, writeUpdate } from "@y/protocols/sync";

export const FRAME_SYNC = 0;
export const FRAME_AWARENESS = 1;
export const FRAME_ERROR = 2;
export const FRAME_ACK = 3;

/** The reasons a message is refused; the client reacts to them (read-only mode, retry, ...). */
export const ERROR_CODES = [
	"read-only",
	"too-large",
	"room-full",
	"rate-limited",
	"awareness-too-large",
	/** A `document.before-store` handler vetoed the update. */
	"vetoed",
	/** The agenda is locked and the update changes its outline (SPEC §6.6). */
	"agenda-locked",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const CLOSE = {
	normal: 1000,
	draining: 1001,
	protocol: 1002,
	binary: 1003,
	policy: 1008,
	failure: 1011,
} as const;

/** A sync frame from the server: `write` writes the sub-message after the frame type. */
export function syncFrame(
	write: (encoder: encoding.Encoder) => void,
): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, FRAME_SYNC);
	write(encoder);
	return encoding.toUint8Array(encoder);
}

/** The server's state vector, asking the client for what it lacks (sync step 1). */
export function step1Frame(doc: Y.Doc): Uint8Array {
	return syncFrame((encoder) => writeSyncStep1(encoder, doc));
}

/** The update of an empty document: what a client with nothing to add answers a state vector with. */
const EMPTY_UPDATE = Y.encodeStateAsUpdate(new Y.Doc());

/** True for an update that changes nothing. */
export function isEmptyUpdate(update: Uint8Array): boolean {
	return (
		update.byteLength === EMPTY_UPDATE.byteLength &&
		update.every((byte, at) => byte === EMPTY_UPDATE[at])
	);
}

/** An update that other clients have to apply. */
export function updateFrame(update: Uint8Array): Uint8Array {
	return syncFrame((encoder) => writeUpdate(encoder, update));
}

/** An awareness update (presence and cursors). */
export function awarenessFrame(update: Uint8Array): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, FRAME_AWARENESS);
	encoding.writeVarUint8Array(encoder, update);
	return encoding.toUint8Array(encoder);
}

/** A refused message: its code, so the client can react. */
export function errorFrame(code: ErrorCode): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, FRAME_ERROR);
	encoding.writeVarString(encoder, code);
	return encoding.toUint8Array(encoder);
}

/** A committed update, by its database id. */
export function ackFrame(updateId: number): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, FRAME_ACK);
	encoding.writeVarUint(encoder, updateId);
	return encoding.toUint8Array(encoder);
}
