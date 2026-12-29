/*
 * What is asked of the services: to hear a part, to find where the agenda items begin, and to write a text. A longer
 * work goes step by step, one request in each. The meeting type is asked anew each time whether it is allowed.
 */
import type { PluginDb, Storage } from "@tingbok/plugin-sdk";
import { and, eq } from "drizzle-orm";
import { plainMarkdown } from "./block.ts";
import { readPart, removeAudio } from "./audio.ts";
import type { Permits } from "./permits.ts";
import { passagesFor } from "./passages.ts";
import {
	portionsOf,
	startsIn,
	startsRequest,
	suggestionRequest,
} from "./prompts.ts";
import {
	type AgendaItem,
	findItem,
	passagesOf as storedPassages,
	saveStart,
	startsOf,
} from "./reading.ts";
import { RefusedError } from "./refusal.ts";
import {
	part,
	passage,
	recording,
	type StoredService,
	suggestion,
	type Task,
	type TaskKind,
} from "./schema.ts";
import type { Service } from "./services.ts";
import type { Done } from "./tasks.ts";
import { passagesOf } from "./transcript.ts";

export type WorkDeps = {
	db: PluginDb;
	storage: Storage;
	permitsOf: (typeId: string) => Promise<Permits>;
	open: (stored: StoredService) => Service;
	/** The agenda with its internal parts. Empty when the protocol is gone. */
	agendaOf: (protocolId: string) => Promise<AgendaItem[]>;
	/** Writes down new work in the transaction that causes it. */
	addTask: (
		tx: PluginDb,
		values: Pick<Task, "id" | "kind" | "protocolId"> & Partial<Task>,
	) => Promise<void>;
};

const NOTHING: Done = { save: async () => {}, isLast: true };

const allowed = <T>(what: T | undefined | false): T => {
	if (what === undefined || what === false) {
		throw new RefusedError({ problem: "not-allowed" });
	}
	return what;
};

/** The service that writes, for text that is internal or not. */
const writerOf = (permits: Permits, isInternal: boolean) =>
	allowed((!isInternal || permits.writesInternal) && permits.writer);

export const assignTask = (protocolId: string, recordingId: string) => ({
	id: `assign:${recordingId}`,
	kind: "assign" as const,
	protocolId,
	recordingId,
});

export function createWork(
	deps: WorkDeps,
): Record<TaskKind, (task: Task) => Promise<Done>> {
	const { db, storage } = deps;
	const recordingOf = async ({ recordingId }: Task) => {
		const [found] = await db
			.select()
			.from(recording)
			.where(eq(recording.id, recordingId!));
		return found;
	};

	return {
		async hear(work) {
			const number = work.part!;
			const found = await recordingOf(work);
			// Deleted since the task was read: its result would not be kept.
			if (found === undefined) return NOTHING;
			const { id: recordingId, protocolId, typeId, seconds, parts } = found;
			const permits = await deps.permitsOf(typeId);
			const listener = allowed(permits.listener);
			const isPart = and(
				eq(part.recordingId, recordingId),
				eq(part.number, number),
			);
			const [stored] = await db.select().from(part).where(isPart);
			const place = { protocolId, recordingId, part: number };
			const audio =
				stored && (await readPart(storage, { ...place, ...stored }));
			if (audio === undefined) throw new RefusedError({ problem: "gone" });
			const heard = passagesOf(await deps.open(listener).hear(audio), {
				number,
				seconds,
			});
			return {
				isLast: true,
				save: async (tx) => {
					if (heard.length > 0) {
						await tx.insert(passage).values(
							heard.map(({ at, text }, index) => ({
								...{ recordingId, part: number, place: index },
								...{ at, text },
							})),
						);
					}
					// One after the other, so that whoever finishes the last part sees all the others.
					await tx
						.select({ id: recording.id })
						.from(recording)
						.where(eq(recording.id, recordingId))
						.for("update");
					await tx.update(part).set({ isHeard: true }).where(isPart);
					const done = await tx.$count(
						part,
						and(eq(part.recordingId, recordingId), eq(part.isHeard, true)),
					);
					if (done === parts && permits.writesInternal) {
						await deps.addTask(tx, assignTask(protocolId, recordingId));
					}
				},
				after: () => removeAudio(storage, place),
			};
		},

		async assign(work) {
			const found = await recordingOf(work);
			const { protocolId } = work;
			const items = await deps.agendaOf(protocolId);
			if (found === undefined || items.length === 0) return NOTHING;
			const permits = await deps.permitsOf(found.typeId);
			const writer = writerOf(permits, true);
			const passages = await storedPassages(db, protocolId);
			// Passages are numbered over all recordings, from 1.
			const portions = portionsOf(
				passages.flatMap(({ recordingId, text }, index) =>
					recordingId === found.id ? [{ number: index + 1, text }] : [],
				),
			);
			const portion = portions[work.step];
			if (portion === undefined) return NOTHING;
			const starts = await startsOf(db, { protocolId, items, passages });
			const [current] = [...starts]
				.filter(([, index]) => index + 1 < portion[0]!.number)
				.toSorted(([, a], [, b]) => b - a);
			const answer = await deps.open(writer).write(
				startsRequest({
					titles: items.map(({ title }) => title),
					current:
						current &&
						items.findIndex(({ anchor }) => anchor === current[0]) + 1,
					passages: portion,
				}),
			);
			const begun = startsIn(answer, {
				items: items.length,
				passages: portion.map(({ number }) => number),
			});
			return {
				isLast: work.step + 1 >= portions.length,
				save: async (tx) => {
					// What somebody set in the meantime stays.
					const known = await startsOf(tx, { protocolId, items, passages });
					for (const [number, at] of begun) {
						const item = items[number - 1]!;
						if (known.has(item.anchor)) continue;
						await saveStart(tx, {
							...{ protocolId, item, items },
							at: passages[at - 1],
						});
					}
				},
			};
		},

		async write(work) {
			const [found] = await db
				.select()
				.from(suggestion)
				.where(eq(suggestion.id, work.suggestionId!));
			if (found === undefined) return NOTHING;
			const { id, protocolId, typeId } = found;
			const items = await deps.agendaOf(protocolId);
			const item = findItem(items, found);
			if (item === undefined) throw new RefusedError({ problem: "gone" });
			const isTranscript = found.source === "transcript";
			const permits = await deps.permitsOf(typeId);
			const writer = writerOf(permits, isTranscript || item.internal);
			const passages = isTranscript ? await storedPassages(db, protocolId) : [];
			const texts = isTranscript
				? passagesFor(item.anchor, {
						starts: await startsOf(db, { protocolId, items, passages }),
						passages,
					})
				: item.notes.split("\n\n").map((text) => ({ text }));
			const portions = portionsOf(texts);
			const portion = portions[work.step] ?? [];
			const material = portion.map(({ text }) => text);
			if (material.join("") === "") {
				// The notes or the start of the item changed while this was waiting.
				if (found.text !== "") return NOTHING;
				throw new RefusedError({ problem: "gone" });
			}
			const answer = await deps.open(writer).write(
				suggestionRequest({
					title: item.title,
					...(isTranscript
						? { notes: item.notes, transcript: material.join("\n") }
						: { notes: material.join("\n\n") }),
					instructions: permits.instructions,
					number: work.step + 1,
					count: portions.length,
				}),
			);
			const isLast = work.step + 1 >= portions.length;
			const text = [found.text, plainMarkdown(answer)]
				.filter((entry) => entry !== "")
				.join("\n\n");
			if (isLast && text === "") {
				throw new RefusedError({ problem: "empty-answer" });
			}
			return {
				isLast,
				save: async (tx) => {
					await tx
						.update(suggestion)
						.set({ text })
						.where(eq(suggestion.id, id));
				},
			};
		},
	};
}
