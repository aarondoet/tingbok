/*
 * The indexer (P6-5): after a protocol's text changes, one transaction gives the nodes that lack an ID
 * their ID (a system edit through the collaboration write path), projects the text into `protocol` and
 * `agenda_item`, runs the plugins' `index` handlers and records how far the text it read goes
 * (`indexed_up_to_id`). It runs as a keyed, delayed job per protocol under the protocol's advisory
 * lock, so two instances never index, or assign IDs, for the same protocol at once. A scheduled job
 * queues the protocols whose text has moved past their `indexed_up_to_id` (a restart, a lost job).
 * Lint is not part of it: the diagnostics are computed where they are read.
 */
import * as Y from "@y/y";
import { eq, sql } from "drizzle-orm";
import type { Context } from "@tingbok/plugin-sdk";
import { getTimezone } from "#lib/time/timezone.ts";
import type { Temporal } from "#lib/time/temporal.ts";
import { assignIds } from "#lib/syntax/edit.ts";
import { parse } from "#lib/syntax/parse.ts";
import { tagsIn } from "#lib/syntax/inline.ts";
import {
	createSyntaxRegistry,
	type SyntaxRegistry,
} from "#lib/syntax/registry.ts";
import type { Database } from "../db/client.ts";
import { agendaItem, protocol } from "../db/schema/index.ts";
import { INDEX_JOB, REINDEX_JOB } from "../collab/keys.ts";
import type { Jobs, JobDefinition } from "../jobs/types.ts";
import type { CoreHooks } from "../hook-points.ts";
import { hookEngine } from "../../plugin-runtime/instance.ts";
import { liveSyntaxRegistry } from "../../plugin-runtime/syntax.ts";
import {
	lockProtocolShared,
	readDocument,
	SOURCE_TEXT,
	staleProtocols,
	yieldToTyping,
} from "../protocol-access/document.ts";
import type { AppendIn } from "../protocol-access/history.ts";
import { transformed } from "#lib/syntax/transforms.ts";
import { indexableTree, projectTree } from "./project.ts";
import { replaceProtocolTags } from "./tags.ts";

export { INDEX_JOB, REINDEX_JOB };
export { staleProtocols };
export type { Projection } from "./project.ts";

/** The reindex job runs every ten minutes; it queues at most this many protocols per run. */
export const REINDEX_CRON = "*/10 * * * *";
export const REINDEX_BATCH = 200;

export type IndexerDeps = {
	database: Database;
	/** The syntax the text is read with: core's, plus the enabled plugins' contributions. */
	registry: () => SyntaxRegistry | Promise<SyntaxRegistry>;
	/** Appends an update in the caller's transaction, as the collaboration store does. */
	appendIn: AppendIn;
	/** Called after a transaction that assigned IDs to the text commits, so this instance's open rooms send it on. */
	afterCommit(protocolId: string): void;
	/** Fires `document.indexed` and `protocol.update-meta` (after) in the indexing transaction. */
	hooks: CoreHooks;
	/** The locale and time zone the plugins' handlers run with. */
	context: () => Promise<Context>;
};

export type IndexResult =
	| { status: "missing" }
	| { status: "indexed"; upToId: number; idsAssigned: number };

type StoredSchedule = {
	startsAtLocal: Temporal.PlainDateTime | null;
	endsAtLocal: Temporal.PlainDateTime | null;
	dateOnly: boolean;
};

/** The schedule columns a status stores: a planned protocol has none. */
function scheduleOf(
	status: string,
	projection: StoredSchedule,
): StoredSchedule {
	return status === "planned"
		? { startsAtLocal: null, endsAtLocal: null, dateOnly: false }
		: {
				startsAtLocal: projection.startsAtLocal,
				endsAtLocal: projection.endsAtLocal,
				dateOnly: projection.dateOnly,
			};
}

function sameTime(
	a: Temporal.PlainDateTime | null,
	b: Temporal.PlainDateTime | null,
): boolean {
	return a === null || b === null ? a === b : a.equals(b);
}

function scheduleChanged(a: StoredSchedule, b: StoredSchedule): boolean {
	return (
		!sameTime(a.startsAtLocal, b.startsAtLocal) ||
		!sameTime(a.endsAtLocal, b.endsAtLocal) ||
		a.dateOnly !== b.dateOnly
	);
}

/** The advisory lock key of a protocol's indexing; the lock is held until the transaction ends. */
export function indexLockKey(protocolId: string): string {
	return `index:${protocolId}`;
}

/**
 * Indexes one protocol in one transaction, under its advisory lock. Idempotent: running it on an
 * unchanged text rewrites the same rows and assigns no ID.
 */
export async function indexProtocol(
	deps: IndexerDeps,
	protocolId: string,
): Promise<IndexResult> {
	const result = await deps.database.transaction<IndexResult>(async (tx) => {
		// raw-sql: the protocol's indexing lock; Drizzle has no helper for pg_advisory_xact_lock.
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${indexLockKey(protocolId)}, 0))`,
		);
		const row = await tx.query.protocol.findFirst({
			columns: {
				id: true,
				typeId: true,
				status: true,
				startsAtLocal: true,
				endsAtLocal: true,
				dateOnly: true,
				indexedUpToId: true,
			},
			where: { id: protocolId },
		});
		if (!row) return { status: "missing" };
		const registry = await deps.registry();
		const context = await deps.context();
		await lockProtocolShared(tx, protocolId);
		const { doc, upToId: loadedUpTo } = await readDocument(tx, protocolId);
		let upToId = loadedUpTo;
		yieldToTyping(doc);
		const source = doc.get(SOURCE_TEXT) as Y.Node;

		// The ID pass writes into a copy of the loaded document; its difference is the system update.
		const before = Y.encodeStateVector(doc);
		const idsAssigned = await assignIds(source, registry, {
			mode: "live",
			protocolId,
			context,
		});
		if (idsAssigned > 0) {
			upToId = await deps.appendIn(
				tx,
				protocolId,
				Y.encodeStateAsUpdate(doc, before),
				{ kind: "system" },
			);
		}

		const tree = parse(source.toString(), registry.parseOptions);
		const projection = projectTree(tree);
		// A planned protocol has no times yet (its date is in the slug).
		const schedule = scheduleOf(row.status, projection);
		await tx
			.update(protocol)
			.set({
				...schedule,
				hasInternal: projection.hasInternal,
				indexedUpToId: upToId,
			})
			.where(eq(protocol.id, protocolId));
		await tx.delete(agendaItem).where(eq(agendaItem.protocolId, protocolId));
		if (projection.agenda.length > 0) {
			await tx
				.insert(agendaItem)
				.values(projection.agenda.map((item) => ({ protocolId, ...item })));
		}
		await replaceProtocolTags(tx, protocolId, tagsIn(tree));

		// Plugin projections: live-activated namespaces only (a compile handles the others).
		const visible = transformed(
			indexableTree(tree, registry),
			registry,
			context,
		);
		for (const { contribution } of registry.registrations) {
			if (
				!contribution.index ||
				contribution.identity?.activation === "compile"
			) {
				continue;
			}
			await contribution.index(visible, {
				...context,
				mode: "live",
				protocolId,
			});
		}

		// A changed schedule is a change of the protocol's metadata. There is no `before` step: the text
		// is already stored, and a veto would only make the job retry.
		if (scheduleChanged(row, schedule)) {
			await deps.hooks.run(
				"protocol.update-meta",
				{
					protocolId,
					typeId: row.typeId,
					...(schedule.startsAtLocal
						? {
								date: schedule.dateOnly
									? schedule.startsAtLocal.toPlainDate()
									: schedule.startsAtLocal,
							}
						: {}),
				},
				{ tx },
			);
		}
		// A draft's save: a person's update that the index has not seen (the system's own edits are not saves).
		if (row.status === "draft") {
			const saved = await tx.query.documentUpdate.findFirst({
				columns: { id: true },
				where: {
					protocolId,
					actorKind: "user",
					id: { gt: row.indexedUpToId ?? 0 },
				},
			});
			if (saved !== undefined) {
				await deps.hooks.run(
					"document.draft-saved",
					{ protocolId, typeId: row.typeId },
					{ tx },
				);
			}
		}
		await deps.hooks.run(
			"document.indexed",
			{ protocolId, typeId: row.typeId, upToId },
			{ tx },
		);
		return { status: "indexed", upToId, idsAssigned };
	});
	if (result.status === "indexed" && result.idsAssigned > 0) {
		deps.afterCommit(protocolId);
	}
	return result;
}

const RETRY = {
	limit: 5,
	delaySeconds: 60,
	backoff: true,
	maxDelaySeconds: 3600,
} as const;

/** The indexing job (keyed by protocol) and the scheduled reindex that queues the stale ones. */
export async function indexerJobs(
	deps: IndexerDeps,
	jobs: () => Pick<Jobs, "enqueue">,
): Promise<JobDefinition[]> {
	return [
		{
			name: INDEX_JOB,
			keyed: true,
			retry: RETRY,
			handler: async (data) => {
				await indexProtocol(deps, (data as { protocolId: string }).protocolId);
			},
		},
		{
			name: REINDEX_JOB,
			retry: RETRY,
			handler: async () => {
				for (const protocolId of await staleProtocols(
					deps.database,
					REINDEX_BATCH,
				)) {
					await jobs().enqueue(
						INDEX_JOB,
						{ protocolId },
						{ singletonKey: protocolId },
					);
				}
			},
			schedule: { cron: REINDEX_CRON, tz: await getTimezone() },
		},
	];
}

/** The core registry: the registry of an instance on which no plugin contributes syntax. */
export function coreRegistry(): SyntaxRegistry {
	return createSyntaxRegistry([]);
}

/** The instance's dependencies, resolved when a job runs. */
export async function instanceIndexerDeps(): Promise<IndexerDeps> {
	const [{ db }, { appendUpdateIn, notifyOpenRooms }] = await Promise.all([
		import("../db/index.ts"),
		import("../collab/index.ts"),
	]);
	return {
		database: db(),
		registry: () => liveSyntaxRegistry(),
		appendIn: appendUpdateIn,
		afterCommit: notifyOpenRooms,
		hooks: hookEngine.core,
		context: async () => ({ locale: "en", timeZone: await getTimezone() }),
	};
}
