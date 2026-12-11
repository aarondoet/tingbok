/*
 * The client's side of the collaboration socket's frames (the server's wire format is
 * `src/lib/server/collab/wire.ts`; a test keeps the two in step). Every frame is one binary message:
 * a varuint message type, then the message. The client sends sync and awareness frames and reads
 * all four types.
 *
 * Kept apart from the server module so that the browser bundle never imports server code.
 */
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as Y from "@y/y";
import {
	messageYjsSyncStep2,
	writeSyncStep1,
	writeUpdate,
} from "@y/protocols/sync";

export const FRAME_SYNC = 0;
export const FRAME_AWARENESS = 1;
export const FRAME_ERROR = 2;
export const FRAME_ACK = 3;

/** A sync frame: `write` writes the sub-message after the frame type. */
export function syncFrame(
	write: (encoder: encoding.Encoder) => void,
): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, FRAME_SYNC);
	write(encoder);
	return encoding.toUint8Array(encoder);
}

/** The client's state vector, asking the server for what it lacks (sync step 1). */
export function step1Frame(doc: Y.Doc): Uint8Array {
	return syncFrame((encoder) => writeSyncStep1(encoder, doc));
}

/** The update of an empty document: what the server takes as nothing to store (`isEmptyUpdate`). */
const EMPTY_UPDATE = Y.encodeStateAsUpdate(new Y.Doc());

/**
 * True for an update that changes nothing. The server stores nothing for it and does not acknowledge
 * it, so the client must not count it as sent (the same check as `src/lib/server/collab/wire.ts`).
 */
export function isEmptyUpdate(update: Uint8Array): boolean {
	return (
		update.byteLength === EMPTY_UPDATE.byteLength &&
		update.every((byte, at) => byte === EMPTY_UPDATE[at])
	);
}

/** The answer to the server's state vector: the update that brings the server up to this client. */
export function step2Frame(update: Uint8Array): Uint8Array {
	return syncFrame((encoder) => {
		encoding.writeVarUint(encoder, messageYjsSyncStep2);
		encoding.writeVarUint8Array(encoder, update);
	});
}

/** An update that the server has to apply and relay. */
export function updateFrame(update: Uint8Array): Uint8Array {
	return syncFrame((encoder) => writeUpdate(encoder, update));
}

/** An awareness update (presence and cursors) of this client. */
export function awarenessFrame(update: Uint8Array): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, FRAME_AWARENESS);
	encoding.writeVarUint8Array(encoder, update);
	return encoding.toUint8Array(encoder);
}

/** The message type of a frame and a decoder positioned after it. */
export function readFrame(bytes: Uint8Array): {
	type: number;
	decoder: decoding.Decoder;
} {
	const decoder = decoding.createDecoder(bytes);
	return { type: decoding.readVarUint(decoder), decoder };
}
