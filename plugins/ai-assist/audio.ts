/*
 * The audio of recordings: files of the plugin, `<protocol>/<recording>/<part>/<piece>`. The path says what a file
 * belongs to, so everything of a protocol can be deleted also when its rows are gone.
 */
import type { Storage } from "@tingbok/plugin-sdk";
import type { PartType } from "./types.ts";

const PAGE = 1000;
const two = (value: number) => String(value).padStart(2, "0");

export type PartPlace = {
	protocolId: string;
	recordingId: string;
	part: number;
};

const partPath = ({ protocolId, recordingId, part }: PartPlace) =>
	`${protocolId}/${recordingId}/${two(part)}/`;

export const putPiece = (
	storage: Storage,
	place: PartPlace & { piece: number },
	bytes: Uint8Array,
): Promise<void> => storage.put(`${partPath(place)}${two(place.piece)}`, bytes);

const keysOf = async (storage: Storage, prefix: string): Promise<string[]> =>
	(await storage.list({ prefix, limit: PAGE })).map(({ key }) => key);

/** Whether exactly the pieces from 0 to `count - 1` of a part are there. */
export async function isComplete(
	storage: Storage,
	place: PartPlace,
	count: number,
): Promise<boolean> {
	const keys = await keysOf(storage, partPath(place));
	return (
		keys.length === count &&
		keys.every((key, index) => key.endsWith(`/${two(index)}`))
	);
}

/** The audio of a part, or `undefined` when a piece is gone. */
export async function readPart(
	storage: Storage,
	{ pieces, type, ...place }: PartPlace & { pieces: number; type: PartType },
): Promise<{ bytes: Uint8Array; type: PartType } | undefined> {
	const read: Uint8Array[] = [];
	for (let piece = 0; piece < pieces; piece += 1) {
		const bytes = await storage.get(`${partPath(place)}${two(piece)}`);
		if (bytes === undefined) return undefined;
		read.push(bytes);
	}
	return { bytes: new Uint8Array(Buffer.concat(read)), type };
}

/** Deletes the files of a protocol, of one recording or of one part. */
export async function removeAudio(
	storage: Storage,
	place: Pick<PartPlace, "protocolId"> & Partial<PartPlace>,
): Promise<void> {
	const { protocolId, recordingId, part } = place;
	const prefix =
		recordingId === undefined
			? `${protocolId}/`
			: part === undefined
				? `${protocolId}/${recordingId}/`
				: partPath({ protocolId, recordingId, part });
	for (;;) {
		const keys = await keysOf(storage, prefix);
		for (const key of keys) await storage.delete(key);
		if (keys.length < PAGE) return;
	}
}

/** The recordings and parts of a protocol that have files. */
export async function partsWithAudio(
	storage: Storage,
	protocolId: string,
): Promise<{ recordingId: string; part: number }[]> {
	const parts = new Map<string, { recordingId: string; part: number }>();
	let after: string | undefined;
	for (;;) {
		const files = await storage.list({
			prefix: `${protocolId}/`,
			limit: PAGE,
			...(after === undefined ? {} : { after }),
		});
		for (const { key } of files) {
			const [, recordingId, part] = key.split("/");
			parts.set(`${recordingId}/${part}`, {
				recordingId: recordingId!,
				part: Number(part),
			});
		}
		if (files.length < PAGE) return [...parts.values()];
		after = files.at(-1)!.key;
	}
}
