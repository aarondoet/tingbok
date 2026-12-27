/*
 * What the administration page reads and writes: the policies, the marks, the legal holds and the run log. Every
 * function takes the caller's `db`, which is the transaction of the action.
 */
import type {
	DatasetInfo,
	Datasets,
	PluginDb,
	ServerContext,
} from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, count, desc, eq, gt, inArray, or } from "drizzle-orm";
import { EXEMPT, type ExemptReason } from "./decisions.ts";
import { hold, mark, policy, run } from "./schema.ts";
import {
	type HoldChanged,
	type Policy,
	POLICY_STATUSES,
	PROTOCOLS,
	type RunCounts,
} from "./types.ts";

/** The runs the page shows. */
const SHOWN_RUNS = 20;
/** The marks of one page of the list. */
export const MARKS_PAGE = 50;

type Audit = ServerContext["audit"];
/** Reports that a hold was set or lifted, in the transaction of the change. */
type Emit = (tx: PluginDb, event: HoldChanged) => Promise<void>;
/** What changing a hold writes beside its row. */
export type HoldPorts = { audit: Audit; emit: Emit };

const changeOf = (protocolId: string, pluginId: string): HoldChanged => ({
	protocolId,
	...(pluginId === "" ? {} : { pluginId }),
});

/** A change that was refused, by a code the page has a text for. */
export type Refusal =
	| "unknown-dataset"
	| "invalid-policies"
	| "unknown-protocol"
	| "already-held"
	| "not-found";

export type DatasetView = {
	key: string;
	label: string;
	/** What a purge does; absent for a dataset no policy can be given for. */
	effect?: "delete" | "forget";
	/** Why there is no policy: decided for our own datasets, `unsupported` for another plugin's. */
	exempt?: ExemptReason;
	byType: boolean;
	byStatus: boolean;
	policies: Policy[];
	marked: number;
};

/** Whether a policy may name a meeting type. */
export const isByType = (dataset: DatasetInfo): boolean =>
	dataset.owners.includes("meetingType");
export const isByStatus = (dataset: DatasetInfo): boolean =>
	dataset.key === PROTOCOLS;

/** The datasets with their policies and the number of their marked records; those with a purge come first. */
export async function listDatasets(
	db: PluginDb,
	datasets: Pick<Datasets, "all">,
): Promise<DatasetView[]> {
	const policies = await db
		.select()
		.from(policy)
		.orderBy(asc(policy.typeId), asc(policy.status));
	const marks = await db
		.select({ dataset: mark.dataset, marked: count() })
		.from(mark)
		.where(eq(mark.state, "marked"))
		.groupBy(mark.dataset);
	const views = datasets.all().map((dataset): DatasetView => ({
		key: dataset.key,
		label: dataset.label(),
		...(dataset.purge === undefined
			? { exempt: EXEMPT[dataset.key] ?? ("unsupported" as const) }
			: { effect: dataset.purge }),
		byType: isByType(dataset),
		byStatus: isByStatus(dataset),
		policies: policies
			.filter((entry) => entry.dataset === dataset.key)
			.map(({ typeId, status, days }) => ({ typeId, status, days })),
		marked: marks.find((entry) => entry.dataset === dataset.key)?.marked ?? 0,
	}));
	return [
		...views.filter((view) => view.effect !== undefined),
		...views.filter((view) => view.effect === undefined),
	];
}

/** The dataset of this key that a policy may be given for. */
export function purgeable(
	datasets: Pick<Datasets, "all">,
	key: string,
): DatasetInfo | undefined {
	return datasets
		.all()
		.find((dataset) => dataset.key === key && dataset.purge !== undefined);
}

/** Whether these rules fit the dataset: no meeting type or status it does not know, and each place once. */
export function fits(
	dataset: DatasetInfo,
	policies: readonly Policy[],
): boolean {
	const places = new Set(
		policies.map(({ typeId, status }) => `${status}/${typeId}`),
	);
	return (
		places.size === policies.length &&
		policies.every(
			({ typeId, status, days }) =>
				(typeId === "" || isByType(dataset)) &&
				(isByStatus(dataset)
					? (POLICY_STATUSES as readonly string[]).includes(status)
					: status === "") &&
				// "Keep" only means something as the exception of a meeting type.
				(typeId !== "" || days !== null),
		)
	);
}

/**
 * Replaces the rules of a dataset. Its marks go, so the grace period of every record starts anew under the new
 * rules; exemptions stay.
 */
export async function savePolicies(
	tx: PluginDb,
	audit: Audit,
	{ dataset, policies }: { dataset: string; policies: readonly Policy[] },
): Promise<void> {
	const before = await tx
		.select({ typeId: policy.typeId, status: policy.status, days: policy.days })
		.from(policy)
		.where(eq(policy.dataset, dataset));
	await tx.delete(policy).where(eq(policy.dataset, dataset));
	if (policies.length > 0) {
		await tx
			.insert(policy)
			.values(policies.map((entry) => ({ dataset, ...entry })));
	}
	await tx
		.delete(mark)
		.where(and(eq(mark.dataset, dataset), eq(mark.state, "marked")));
	await audit.write(tx, {
		action: "policy.changed",
		subject: dataset,
		data: { before, after: policies },
	});
}

export type MarkView = {
	dataset: string;
	recordId: string;
	state: "marked" | "exempt";
	at: Temporal.Instant;
};

/** One page of the marked and the exempt records, by dataset and id. */
export async function listMarks(
	db: PluginDb,
	{
		state,
		after,
	}: {
		state: "marked" | "exempt";
		after?: { dataset: string; recordId: string } | undefined;
	},
): Promise<{ marks: MarkView[]; more: boolean }> {
	const rows = await db
		.select({
			dataset: mark.dataset,
			recordId: mark.recordId,
			state: mark.state,
			at: mark.at,
		})
		.from(mark)
		.where(
			and(
				eq(mark.state, state),
				after === undefined
					? undefined
					: or(
							gt(mark.dataset, after.dataset),
							and(
								eq(mark.dataset, after.dataset),
								gt(mark.recordId, after.recordId),
							),
						),
			),
		)
		.orderBy(asc(mark.dataset), asc(mark.recordId))
		.limit(MARKS_PAGE + 1);
	return { marks: rows.slice(0, MARKS_PAGE), more: rows.length > MARKS_PAGE };
}

/** The short names of records, by dataset; a dataset that is not there now names none. */
export async function titlesOf(
	datasets: Pick<Datasets, "all" | "titles">,
	records: readonly { dataset: string; recordId: string }[],
): Promise<(record: { dataset: string; recordId: string }) => string> {
	const there = new Set(datasets.all().map((dataset) => dataset.key));
	const titles = new Map<string, Map<string, string>>();
	for (const key of new Set(records.map((record) => record.dataset))) {
		if (!there.has(key)) continue;
		const ids = records
			.filter((record) => record.dataset === key)
			.map((record) => record.recordId);
		titles.set(key, await datasets.titles(key, ids));
	}
	return ({ dataset, recordId }) =>
		titles.get(dataset)?.get(recordId) ?? recordId;
}

/**
 * Keeps a marked record, or lifts the exemption. A record whose exemption is lifted has no mark, so the next run
 * marks it with a grace period of its own.
 */
export async function setExempt(
	tx: PluginDb,
	audit: Audit,
	{
		dataset,
		recordId,
		exempt,
		at,
	}: {
		dataset: string;
		recordId: string;
		exempt: boolean;
		at: Temporal.Instant;
	},
): Promise<Refusal | undefined> {
	const place = and(eq(mark.dataset, dataset), eq(mark.recordId, recordId));
	const change = exempt
		? tx
				.update(mark)
				.set({ state: "exempt", at })
				.where(and(place, eq(mark.state, "marked")))
				.returning({ recordId: mark.recordId })
		: tx
				.delete(mark)
				.where(and(place, eq(mark.state, "exempt")))
				.returning({ recordId: mark.recordId });
	const changed = await change;
	if (changed.length === 0) return "not-found";
	await audit.write(tx, {
		action: exempt ? "record.exempted" : "record.exemption-lifted",
		subject: recordId,
		data: { dataset },
	});
	return undefined;
}

/** Which of these protocols are under a legal hold. */
export async function heldOf(
	db: PluginDb,
	protocolIds: readonly string[],
): Promise<Set<string>> {
	if (protocolIds.length === 0) return new Set();
	const rows = await db
		.select({ protocolId: hold.protocolId })
		.from(hold)
		.where(inArray(hold.protocolId, [...protocolIds]));
	return new Set(rows.map((row) => row.protocolId));
}

export function listHolds(db: PluginDb): Promise<(typeof hold.$inferSelect)[]> {
	return db
		.select()
		.from(hold)
		.orderBy(desc(hold.createdAt), asc(hold.protocolId), asc(hold.pluginId));
}

export async function setHold(
	tx: PluginDb,
	{ audit, emit }: HoldPorts,
	{
		protocolId,
		pluginId = "",
		reason,
		at,
		createdBy,
	}: {
		protocolId: string;
		/** The plugin that sets a hold of its own; absent for an administrator. */
		pluginId?: string;
		reason: string;
		at: Temporal.Instant;
		/** The user who sets it. */
		createdBy?: string | undefined;
	},
): Promise<Refusal | undefined> {
	const added = await tx
		.insert(hold)
		.values({
			protocolId,
			pluginId,
			reason,
			createdBy: createdBy ?? null,
			createdAt: at,
		})
		.onConflictDoNothing()
		.returning({ protocolId: hold.protocolId });
	if (added.length === 0) return "already-held";
	// A mark made before the hold would otherwise be ripe on the day the hold is lifted.
	await tx
		.delete(mark)
		.where(
			and(
				eq(mark.dataset, PROTOCOLS),
				eq(mark.recordId, protocolId),
				eq(mark.state, "marked"),
			),
		);
	await audit.write(tx, {
		action: "hold.set",
		subject: protocolId,
		data: { reason, ...(pluginId === "" ? {} : { plugin: pluginId }) },
	});
	await emit(tx, changeOf(protocolId, pluginId));
	return undefined;
}

export async function liftHold(
	tx: PluginDb,
	{ audit, emit }: HoldPorts,
	{ protocolId, pluginId = "" }: { protocolId: string; pluginId?: string },
): Promise<Refusal | undefined> {
	const [lifted] = await tx
		.delete(hold)
		.where(and(eq(hold.protocolId, protocolId), eq(hold.pluginId, pluginId)))
		.returning({ reason: hold.reason });
	if (lifted === undefined) return "not-found";
	await audit.write(tx, {
		action: "hold.lifted",
		subject: protocolId,
		data: {
			reason: lifted.reason,
			...(pluginId === "" ? {} : { plugin: pluginId }),
		},
	});
	await emit(tx, changeOf(protocolId, pluginId));
	return undefined;
}

export type RunView = {
	id: string;
	state: "running" | "done" | "failed";
	manual: boolean;
	startedAt: Temporal.Instant;
	finishedAt: Temporal.Instant | null;
	counts: RunCounts;
};

/** The newest runs first. */
export async function listRuns(db: PluginDb): Promise<RunView[]> {
	const rows = await db
		.select()
		.from(run)
		.orderBy(desc(run.startedAt), desc(run.id))
		.limit(SHOWN_RUNS);
	return rows.map(
		({ id, state, requestedBy, startedAt, finishedAt, counts }) => ({
			id,
			state,
			manual: requestedBy !== null,
			startedAt,
			finishedAt,
			counts,
		}),
	);
}
