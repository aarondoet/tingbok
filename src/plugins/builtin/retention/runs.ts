/*
 * The runs (ADR 0074): marking what is due and purging what stayed due through the grace period. At most one run
 * is unfinished. Whoever works on it holds a lease and renews it after every step; a run that outlasts one job is
 * continued by the next, and one whose instance died is taken over when the lease has ended. A purge commits on the
 * connection of the dataset's owner, never together with the marks, so every step may be repeated: a record that
 * was purged before its mark was removed is no longer due, and the mark is released.
 */
import type { DatasetInfo, Logger, PluginDb } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import {
	and,
	desc,
	eq,
	inArray,
	isNull,
	lt,
	ne,
	notInArray,
	or,
} from "drizzle-orm";
import { daysBefore, type DueDeps, duePages } from "./due.ts";
import { mark, policy, run } from "./schema.ts";
import type {
	DatasetCounts,
	Policy,
	RecordsPurged,
	RecordToPurge,
} from "./types.ts";

/** How long a lease lasts without a sign of life. */
const LEASE_MINUTES = 5;
/** How long one job works on a run before the next one continues it; a job may take fifteen minutes. */
const BUDGET_MINUTES = 8;
/** The records purged in one transaction. */
const PURGE_BATCH = 20;
/** The runs the log keeps. */
const KEPT_RUNS = 100;

export type RunDeps = DueDeps & {
	db: PluginDb;
	graceDays(): Promise<number>;
	newId(): string;
	logger: Pick<Logger, "warn" | "error">;
	/** Whether a plugin objects to purging the record; it throws when a plugin could not answer. */
	refused(record: RecordToPurge): Promise<boolean>;
	/** Reports purged records, in the transaction that removes their marks. */
	purged(tx: PluginDb, records: RecordsPurged): Promise<void>;
	/** Records that a run finished, in the transaction that finishes it. */
	finished(
		tx: PluginDb,
		entry: { runId: string; failed: boolean; counts: Counts },
	): Promise<void>;
};

type Counts = Record<string, DatasetCounts>;
type RunRow = typeof run.$inferSelect;

/** Another instance took the run over: this one stops without a trace. */
class LeaseLost extends Error {
	override name = "LeaseLost";
}

/**
 * What became of a call: the run is `finished`, `unfinished` and waits for its next job, or `busy` because another
 * job works on it.
 */
export type RunOutcome = "finished" | "unfinished" | "busy";

/** Starts a run, or takes over the unfinished one; undefined while another job holds its lease. */
async function claim(
	deps: RunDeps,
	worker: string,
	requestedBy: string | undefined,
): Promise<RunRow | undefined> {
	const now = deps.now();
	const lease = {
		leaseBy: worker,
		leaseUntil: now.add({ minutes: LEASE_MINUTES }),
	};
	const [started] = await deps.db
		.insert(run)
		.values({
			id: deps.newId(),
			state: "running",
			requestedBy: requestedBy ?? null,
			startedAt: now,
			finished: [],
			counts: {},
			...lease,
		})
		.onConflictDoNothing()
		.returning();
	if (started !== undefined) return started;
	const [taken] = await deps.db
		.update(run)
		.set(lease)
		.where(
			and(
				eq(run.state, "running"),
				or(isNull(run.leaseUntil), lt(run.leaseUntil, now)),
			),
		)
		.returning();
	return taken;
}

/** Works on the unfinished run, or on a new one, until it is finished or this job's time is up. */
export async function work(
	deps: RunDeps,
	requestedBy?: string,
): Promise<RunOutcome> {
	const worker = deps.newId();
	const claimed = await claim(deps, worker, requestedBy);
	if (claimed === undefined) return "busy";
	const stopAt = deps.now().add({ minutes: BUDGET_MINUTES });
	const outOfTime = () => Temporal.Instant.compare(deps.now(), stopAt) >= 0;
	const finished = new Set(claimed.finished);
	const counts: Counts = claimed.counts;
	const mine = and(
		eq(run.id, claimed.id),
		eq(run.state, "running"),
		eq(run.leaseBy, worker),
	);

	/** Writes the position and renews the lease; the run belongs to someone else when no row answers. */
	async function save(
		values: Partial<typeof run.$inferInsert>,
		db: PluginDb = deps.db,
	): Promise<void> {
		const saved = await db
			.update(run)
			.set({
				counts,
				finished: [...finished],
				leaseUntil: deps.now().add({ minutes: LEASE_MINUTES }),
				...values,
			})
			.where(mine)
			.returning({ id: run.id });
		if (saved.length === 0) throw new LeaseLost();
	}

	try {
		const policies = await deps.db.select().from(policy);
		const datasets = deps.datasets
			.all()
			.filter((dataset) => dataset.purge !== undefined);
		await dropForeignMarks(
			deps,
			datasets.map((dataset) => dataset.key),
		);
		let cursor = claimed.cursor ?? undefined;
		for (const dataset of datasets) {
			if (finished.has(dataset.key)) continue;
			const own = policies.filter((entry) => entry.dataset === dataset.key);
			const count = (counts[dataset.key] ??= {
				marked: 0,
				purged: 0,
				released: 0,
				failed: 0,
			});
			try {
				for await (const page of duePages(deps, dataset, own, cursor)) {
					await handlePage(deps, {
						dataset,
						runId: claimed.id,
						ids: page.ids,
						count,
						renew: () => save({}),
					});
					await save({ cursor: page.cursor ?? null });
					if (page.cursor !== undefined && outOfTime()) {
						await save({ leaseBy: null, leaseUntil: null });
						return "unfinished";
					}
				}
				count.released += await release(deps, dataset, claimed.id);
			} catch (error) {
				if (error instanceof LeaseLost) throw error;
				// One dataset that fails does not keep the others from their run. Its marks stay as they are.
				deps.logger.error(
					{ error, dataset: dataset.key },
					"A retention run could not finish a dataset",
				);
				count.error = true;
			}
			finished.add(dataset.key);
			cursor = undefined;
			await save({ cursor: null });
			if (outOfTime() && datasets.some(({ key }) => !finished.has(key))) {
				await save({ leaseBy: null, leaseUntil: null });
				return "unfinished";
			}
		}
		const failed = Object.values(counts).some(
			(count) => count.error === true || count.failed > 0,
		);
		await deps.db.transaction(async (tx) => {
			await save(
				{
					state: failed ? "failed" : "done",
					finishedAt: deps.now(),
					leaseBy: null,
					leaseUntil: null,
				},
				tx,
			);
			await deps.finished(tx, { runId: claimed.id, failed, counts });
			await pruneRuns(tx);
		});
		return "finished";
	} catch (error) {
		if (error instanceof LeaseLost) return "busy";
		// The queue tries the job again in a few seconds; the lease must not keep it out.
		await deps.db
			.update(run)
			.set({ leaseBy: null, leaseUntil: null })
			.where(mine);
		throw error;
	}
}

/** Marks a page's due records and purges those whose grace period has passed. */
async function handlePage(
	deps: RunDeps,
	{
		dataset,
		runId,
		ids,
		count,
		renew,
	}: {
		dataset: DatasetInfo;
		runId: string;
		ids: readonly string[];
		count: DatasetCounts;
		renew: () => Promise<void>;
	},
): Promise<void> {
	if (ids.length === 0) return;
	const now = deps.now();
	const added = await deps.db
		.insert(mark)
		.values(
			ids.map((recordId) => ({
				dataset: dataset.key,
				recordId,
				state: "marked" as const,
				at: now,
				seenBy: runId,
			})),
		)
		.onConflictDoNothing()
		.returning({ recordId: mark.recordId });
	count.marked += added.length;
	const ofPage = and(
		eq(mark.dataset, dataset.key),
		inArray(mark.recordId, [...ids]),
	);
	await deps.db.update(mark).set({ seenBy: runId }).where(ofPage);
	const graceEnd = daysBefore(now, await deps.graceDays());
	const expired = await deps.db
		.select({ recordId: mark.recordId })
		.from(mark)
		.where(and(ofPage, eq(mark.state, "marked"), lt(mark.at, graceEnd)));
	for (let start = 0; start < expired.length; start += PURGE_BATCH) {
		const batch = expired
			.slice(start, start + PURGE_BATCH)
			.map(({ recordId }) => recordId);
		const { purged, failed, kept } = await purgeBatch(deps, dataset.key, batch);
		count.purged += purged.length;
		count.failed += failed;
		if (kept > 0) count.kept = (count.kept ?? 0) + kept;
		if (purged.length > 0) {
			await deps.db.transaction(async (tx) => {
				await tx
					.delete(mark)
					.where(
						and(eq(mark.dataset, dataset.key), inArray(mark.recordId, purged)),
					);
				await deps.purged(tx, { dataset: dataset.key, recordIds: purged });
			});
		}
		await renew();
	}
}

/**
 * Purges a batch, without the records another plugin objects to or could not be asked about. When it fails, each
 * record is tried on its own, so one that cannot be purged does not keep the others. A record that refuses is left
 * marked: the next run checks it again.
 */
async function purgeBatch(
	deps: RunDeps,
	dataset: string,
	ids: string[],
): Promise<{ purged: string[]; failed: number; kept: number }> {
	// The record may have been exempted, or its policy changed, since the page was read.
	const marked = await deps.db
		.select({ recordId: mark.recordId })
		.from(mark)
		.where(
			and(
				eq(mark.dataset, dataset),
				inArray(mark.recordId, ids),
				eq(mark.state, "marked"),
			),
		);
	const left: string[] = [];
	let failed = 0;
	let kept = 0;
	const warn = (error: unknown, id: string) => {
		failed += 1;
		deps.logger.warn(
			{ error, dataset, record: id },
			"A retention run could not purge a record",
		);
	};
	for (const { recordId } of marked) {
		try {
			if (await deps.refused({ dataset, recordId })) kept += 1;
			else left.push(recordId);
		} catch (error) {
			warn(error, recordId);
		}
	}
	if (left.length === 0) return { purged: [], failed, kept };
	const purge = (some: string[]) => deps.datasets.purge(dataset, { ids: some });
	try {
		return { purged: await purge(left), failed, kept };
	} catch {
		const purged: string[] = [];
		for (const id of left) {
			try {
				purged.push(...(await purge([id])));
			} catch (error) {
				warn(error, id);
			}
		}
		return { purged, failed, kept };
	}
}

/** Removes the marks of a dataset that this run did not find due, and the exemptions of records that are gone. */
async function release(
	deps: RunDeps,
	dataset: DatasetInfo,
	runId: string,
): Promise<number> {
	const unseen = and(
		eq(mark.dataset, dataset.key),
		or(isNull(mark.seenBy), ne(mark.seenBy, runId)),
	);
	const released = await deps.db
		.delete(mark)
		.where(and(unseen, eq(mark.state, "marked")))
		.returning({ recordId: mark.recordId });
	const exempt = await deps.db
		.select({ recordId: mark.recordId })
		.from(mark)
		.where(and(unseen, eq(mark.state, "exempt")));
	const ids = exempt.map(({ recordId }) => recordId);
	const existing = await deps.datasets.titles(dataset.key, ids);
	const gone = ids.filter((id) => !existing.has(id));
	if (gone.length > 0) {
		await deps.db
			.delete(mark)
			.where(and(eq(mark.dataset, dataset.key), inArray(mark.recordId, gone)));
	}
	return released.length;
}

/**
 * Removes the marks of datasets that are not there now (their plugin is off), so that the grace period starts anew
 * when they come back. Exemptions stay.
 */
async function dropForeignMarks(
	deps: RunDeps,
	keys: readonly string[],
): Promise<void> {
	await deps.db
		.delete(mark)
		.where(and(eq(mark.state, "marked"), notInArray(mark.dataset, [...keys])));
}

/** Keeps the newest runs of the log. */
async function pruneRuns(tx: PluginDb): Promise<void> {
	const old = tx
		.select({ id: run.id })
		.from(run)
		.where(ne(run.state, "running"))
		.orderBy(desc(run.startedAt), desc(run.id))
		.offset(KEPT_RUNS);
	await tx.delete(run).where(inArray(run.id, old));
}

/** Whether some policy gives an age: without one there is nothing to run. */
export function hasWork(policies: readonly Policy[]): boolean {
	return policies.some(({ days }) => days !== null);
}
