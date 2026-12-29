/*
 * How long things are kept: audio until it was heard, and everything else until the protocol is published. A job looks
 * after each protocol once a day while there is anything of it. It deletes what is 30 days old and the audio that an
 * upload left behind which nobody finished. No setting makes any of this later.
 */
import type { PluginDb, Storage } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import { and, eq, inArray, lte } from "drizzle-orm";
import { partsWithAudio, removeAudio } from "./audio.ts";
import { part, recording, suggestion } from "./schema.ts";
import { isoOf } from "./tasks.ts";
import { KEEP_DAYS } from "./types.ts";

export type KeepingDeps = {
	db: PluginDb;
	storage: Storage;
	now: () => Temporal.Instant;
};

/** An upload that nobody goes on with for this long is given up. Its finished parts stay. */
const ABANDONED_HOURS = 24;

/** Deletes everything of a protocol. */
export async function forgetProtocol(
	{ db, storage }: KeepingDeps,
	protocolId: string,
): Promise<void> {
	await db.transaction(async (tx) => {
		await tx.delete(recording).where(eq(recording.protocolId, protocolId));
		await tx.delete(suggestion).where(eq(suggestion.protocolId, protocolId));
	});
	await removeAudio(storage, { protocolId });
}

/** Deletes what is too old, and audio that nothing needs any more. Answers whether anything is left. */
export async function tidy(
	{ db, storage, now }: KeepingDeps,
	protocolId: string,
): Promise<boolean> {
	const oldest = isoOf(now().subtract({ hours: KEEP_DAYS * 24 }));
	for (const table of [recording, suggestion]) {
		await db
			.delete(table)
			.where(
				and(eq(table.protocolId, protocolId), lte(table.createdAt, oldest)),
			);
	}
	const recordings = await db
		.select()
		.from(recording)
		.where(eq(recording.protocolId, protocolId));
	const parts = await db
		.select()
		.from(part)
		.where(
			inArray(
				part.recordingId,
				recordings.map(({ id }) => id),
			),
		);
	const abandoned = isoOf(now().subtract({ hours: ABANDONED_HOURS }));
	for (const files of await partsWithAudio(storage, protocolId)) {
		const of = recordings.find(({ id }) => id === files.recordingId);
		const row = parts.find(
			({ recordingId, number }) =>
				recordingId === files.recordingId && number === files.part,
		);
		// A part without a row is still on its way, unless nobody goes on with it.
		const isNeeded =
			of !== undefined && (row ? !row.isHeard : of.createdAt > abandoned);
		if (!isNeeded) await removeAudio(storage, { protocolId, ...files });
	}
	const [suggested] = await db
		.select({ id: suggestion.id })
		.from(suggestion)
		.where(eq(suggestion.protocolId, protocolId))
		.limit(1);
	return recordings.length > 0 || suggested !== undefined;
}
