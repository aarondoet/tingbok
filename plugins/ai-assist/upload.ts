/*
 * Sends a recording to the server, part by part and each part in small pieces. A piece that does not arrive is sent
 * again for a while; after that the upload ends, and whoever chooses the same file again goes on where it stopped.
 */
import type * as v from "valibot";
import type { declared } from "./actions.ts";
import { piecePath } from "./paths.ts";
import type { Splitter } from "./split.ts";
import { PIECE_BYTES } from "./types.ts";

/** The pauses before another try, in seconds. */
const PAUSES = [1, 5, 15];
const PART_ATTEMPTS = 3;

/** The upload was refused: the recording was deleted, or the protocol was published. */
export class UploadEnded extends Error {}

type Connection = {
	finishPart: (
		input: v.InferInput<typeof declared.finishPart.input>,
	) => Promise<{ finished: boolean }>;
	fetch: (path: string, init: RequestInit) => Promise<Response>;
	wait: (seconds: number) => Promise<void>;
};

async function sendPiece(
	{ fetch, wait }: Connection,
	path: string,
	body: Uint8Array<ArrayBuffer>,
): Promise<void> {
	for (const pause of [...PAUSES, undefined]) {
		const status = await fetch(path, {
			method: "PUT",
			headers: { "content-type": "application/octet-stream" },
			body,
		}).then(
			(response) => (response.ok ? 200 : response.status),
			() => 0,
		);
		if (status === 200) return;
		if (status >= 400 && status < 500 && status !== 429) {
			throw new UploadEnded();
		}
		if (pause !== undefined) await wait(pause);
	}
	throw new Error("The server cannot be reached");
}

/** Sends the parts that are missing, and tells after each how many are done. */
export async function uploadParts(
	{
		protocolId,
		recordingId,
		missing,
		splitter,
	}: {
		protocolId: string;
		recordingId: string;
		missing: readonly number[];
		splitter: Pick<Splitter, "part">;
	},
	connection: Connection,
	report: (done: number) => void,
): Promise<void> {
	for (const [index, part] of missing.entries()) {
		report(index);
		const { bytes, type } = await splitter.part(part);
		const pieces = Math.ceil(bytes.length / PIECE_BYTES);
		let isFinished = false;
		for (let attempt = 0; !isFinished; attempt += 1) {
			if (attempt === PART_ATTEMPTS) throw new UploadEnded();
			for (let piece = 0; piece < pieces; piece += 1) {
				await sendPiece(
					connection,
					piecePath({ protocolId, recordingId, part, piece }),
					bytes.slice(piece * PIECE_BYTES, (piece + 1) * PIECE_BYTES),
				);
			}
			isFinished = (
				await connection.finishPart({
					...{ protocolId, recordingId, part, pieces, type },
				})
			).finished;
		}
	}
	report(missing.length);
}
