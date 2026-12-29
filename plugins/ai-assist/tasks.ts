/*
 * The work that waits for a service. An attempt first claims its task for a while, so of several instances one asks the
 * service, and when that one stops in between, a job that waits until the claim ends goes on. The result is saved only
 * while the task still exists: what somebody deleted in the meantime, or a publication, never comes back.
 */
import type { PluginDb } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, eq, lte, or } from "drizzle-orm";
import { isFinal, refusalOf } from "./refusal.ts";
import { type Task, task, type TaskKind } from "./schema.ts";

/** A step is tried once and four times again, within about a quarter of an hour. */
export const ATTEMPTS_MAX = 5;
const FIRST_PAUSE = 30;
const LONGEST_PAUSE = 1800;
/** How long an attempt may take before another one starts: longer than any request, and than a job may run. */
const CLAIM = { minutes: 16 };

/** What an attempt achieved: how to keep it, and whether another step follows. */
export type Done = {
	save: (tx: PluginDb) => Promise<void>;
	isLast: boolean;
	/** Runs once the result is kept. */
	after?: () => Promise<void>;
};

export type TaskDeps = {
	db: PluginDb;
	now: () => Temporal.Instant;
	/** Queues the job that works on a task, to start at an instant. */
	enqueue: (
		task: Pick<Task, "id" | "kind">,
		at: Temporal.Instant,
	) => Promise<void>;
	work: Record<TaskKind, (task: Task) => Promise<Done>>;
	/** Tells the open pages that something about a protocol changed. */
	notify: (db: PluginDb, protocolId: string) => Promise<void>;
	log: (details: Record<string, unknown>, message: string) => void;
};

export const isoOf = (instant: Temporal.Instant): string =>
	instant.toString({ smallestUnit: "millisecond" });

/** The pause after an attempt, longer each time, and at least what the service asked for. */
export function pauseAfter(attempts: number, waitSeconds = 0): number {
	const own = FIRST_PAUSE * 2 ** (attempts - 1);
	return Math.min(LONGEST_PAUSE, Math.max(own, Math.ceil(waitSeconds)));
}

/** Makes one attempt at a task that is due. */
export async function runTask(deps: TaskDeps, id: string): Promise<void> {
	const { db } = deps;
	const now = deps.now();
	const [found] = await db
		.select()
		.from(task)
		.where(
			and(
				eq(task.id, id),
				eq(task.isFailed, false),
				lte(task.dueAt, isoOf(now)),
			),
		);
	if (found === undefined) return;
	const until = now.add(CLAIM);
	const claims = found.claims + 1;
	const claimed = await db
		.update(task)
		.set({ claims, attempts: found.attempts + 1, dueAt: isoOf(until) })
		.where(and(eq(task.id, id), eq(task.claims, found.claims)))
		.returning({ id: task.id });
	if (claimed.length === 0) return;
	await deps.enqueue(found, until);
	const own = and(eq(task.id, id), eq(task.claims, claims));

	let done: Done;
	try {
		done = await deps.work[found.kind](found);
	} catch (error) {
		const refusal = refusalOf(error);
		const attempts = found.attempts + 1;
		const isFailed = isFinal(refusal) || attempts >= ATTEMPTS_MAX;
		const next = deps
			.now()
			.add({ seconds: pauseAfter(attempts, refusal.waitSeconds) });
		deps.log(
			{ task: found.kind, problem: refusal.problem, attempts },
			"An AI service gave no answer",
		);
		await db
			.update(task)
			.set({ isFailed, lastError: refusal.problem, dueAt: isoOf(next) })
			.where(own);
		await deps.notify(db, found.protocolId);
		if (!isFailed) await deps.enqueue(found, next);
		return;
	}

	const next = deps.now();
	const isKept = await db.transaction(async (tx) => {
		const rows = done.isLast
			? await tx.delete(task).where(own).returning({ id: task.id })
			: await tx
					.update(task)
					.set({
						step: found.step + 1,
						attempts: 0,
						lastError: null,
						dueAt: isoOf(next),
					})
					.where(own)
					.returning({ id: task.id });
		if (rows.length > 0) {
			await done.save(tx);
			await deps.notify(tx, found.protocolId);
		}
		return rows.length > 0;
	});
	if (!isKept) return;
	await done.after?.();
	if (!done.isLast) await deps.enqueue(found, next);
}

/** Lets what failed for a recording or a suggestion start again, with all its attempts. Answers how much. */
export async function retryTasks(
	{ db, now, enqueue }: Pick<TaskDeps, "db" | "now" | "enqueue">,
	{ protocolId, id }: { protocolId: string; id: string },
): Promise<number> {
	const at = now();
	const again = await db
		.update(task)
		.set({ isFailed: false, attempts: 0, dueAt: isoOf(at) })
		.where(
			and(
				eq(task.protocolId, protocolId),
				eq(task.isFailed, true),
				or(eq(task.recordingId, id), eq(task.suggestionId, id)),
			),
		)
		.returning();
	for (const row of again) await enqueue(row, at);
	return again.length;
}
