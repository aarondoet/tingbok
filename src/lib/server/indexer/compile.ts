/*
 * Compiling a protocol (P6-10): reconciles the items of namespaces that declare
 * `identity.activation: 'compile'` (todos, motions, meetings) with the text. In one transaction under
 * the protocol's indexing lock it writes the missing IDs into the text as system edits, runs the
 * plugins' `index` handlers of those namespaces in `compile` mode (each reconciles in its own plugin
 * transaction, idempotently), and records `compiled_at` and `compiled_up_to_id`. A crash rolls the
 * transaction back and the next run starts again, so it is completed, never half applied. The compile
 * is a keyed job per protocol that waits for a pause in the typing; deleting a protocol reconciles against an
 * empty text.
 */
import * as Y from "@y/y";
import { eq } from "drizzle-orm";
import type { Context } from "@tingbok/plugin-sdk";
import { assignIds } from "#lib/syntax/edit.ts";
import { parse } from "#lib/syntax/parse.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { auditProtocolCompiled } from "../audit/core.ts";
import type { AuditActor, AuditRequest } from "../audit/log.ts";
import type { Transaction } from "../db/client.ts";
import { protocol } from "../db/schema/index.ts";
import {
	COMPILE_JOB,
	COMPILE_MAX_WAIT,
	COMPILE_PAUSE,
} from "../collab/keys.ts";
import type { JobDefinition, Jobs } from "../jobs/types.ts";
import {
	lockProtocolShared,
	readDocument,
	SOURCE_TEXT,
	yieldToTyping,
} from "../protocol-access/document.ts";
import { indexLockKey, type IndexerDeps } from "./index.ts";
import { transformed } from "#lib/syntax/transforms.ts";
import { indexableTree } from "./project.ts";
import { sql } from "drizzle-orm";

export { COMPILE_JOB };

/** The statuses a compile may run in: a published protocol's items are final. */
const COMPILABLE = ["in-progress", "draft", "publishing"];

export type CompileResult =
	| { status: "missing" | "skipped" }
	| { status: "compiled"; upToId: number; idsAssigned: number };

export type CompileOptions = {
	actor?: AuditActor;
	request?: AuditRequest;
	clock?: () => Temporal.Instant;
};

/** Takes the protocol's indexing lock; it is held until the transaction ends. */
async function lockIndexing(tx: Transaction, protocolId: string) {
	// raw-sql: the protocol's indexing lock; Drizzle has no helper for pg_advisory_xact_lock.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${indexLockKey(protocolId)}, 0))`,
	);
}

/** Runs the `index` handlers of the compile-activated namespaces over `tree`, in `compile` mode. */
async function reconcile(
	registry: SyntaxRegistry,
	tree: ReturnType<typeof parse>,
	context: Context,
	protocolId: string,
): Promise<void> {
	const visible = transformed(indexableTree(tree, registry), registry, context);
	for (const { contribution } of registry.registrations) {
		if (contribution.index && contribution.identity?.activation === "compile") {
			await contribution.index(visible, {
				...context,
				mode: "compile",
				protocolId,
			});
		}
	}
}

/**
 * Lets plugins edit the text before it is compiled (`protocol.before-compile`). Outside the compile's
 * transaction, because their edits are writes of their own, which the compile's lock would hold back.
 */
async function beforeCompile(deps: IndexerDeps, protocolId: string) {
	const row = await deps.database.query.protocol.findFirst({
		columns: { status: true, typeId: true },
		where: { id: protocolId },
	});
	// A publishing protocol takes no more edits.
	if (row?.status !== "in-progress" && row?.status !== "draft") return;
	await deps.hooks.run("protocol.before-compile", {
		protocolId,
		typeId: row.typeId,
	});
}

/**
 * Compiles one protocol in its own transaction. Idempotent: on an unchanged text it assigns no ID and
 * reconciles to the same items. Protocols that are missing or not in a compilable status are skipped.
 */
export async function compileProtocol(
	deps: IndexerDeps,
	protocolId: string,
	options: CompileOptions = {},
): Promise<CompileResult> {
	await beforeCompile(deps, protocolId);
	const result = await deps.database.transaction<CompileResult>(async (tx) => {
		await lockIndexing(tx, protocolId);
		const row = await tx.query.protocol.findFirst({
			columns: { id: true, status: true, typeId: true },
			where: { id: protocolId },
		});
		if (!row) return { status: "missing" };
		if (!COMPILABLE.includes(row.status)) return { status: "skipped" };
		const registry = await deps.registry();
		const context = await deps.context();
		await lockProtocolShared(tx, protocolId);
		const { doc, upToId: loadedUpTo } = await readDocument(tx, protocolId);
		let upToId = loadedUpTo;
		yieldToTyping(doc);
		const source = doc.get(SOURCE_TEXT) as Y.Node;
		const before = Y.encodeStateVector(doc);
		const idsAssigned = await assignIds(source, registry, {
			mode: "compile",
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
		await reconcile(
			registry,
			parse(source.toString(), registry.parseOptions),
			context,
			protocolId,
		);
		const now = (options.clock ?? (() => Temporal.Now.instant()))();
		await tx
			.update(protocol)
			.set({ compiledAt: now, compiledUpToId: upToId })
			.where(eq(protocol.id, protocolId));
		// After the reconcile, so a handler sees the items the compile wrote; an `after` event in the same transaction.
		await deps.hooks.run(
			"protocol.compiled",
			{ protocolId, typeId: row.typeId },
			{ tx },
		);
		await auditProtocolCompiled(
			tx,
			{
				actor: options.actor ?? { kind: "system" },
				protocolId,
				after: { upToId, idsAssigned },
				request: options.request,
			},
			options.clock,
		);
		return { status: "compiled", upToId, idsAssigned };
	});
	if (result.status === "compiled" && result.idsAssigned > 0) {
		deps.afterCommit(protocolId);
	}
	return result;
}

/**
 * Reconciles a protocol that is about to be deleted against an empty text, in the caller's
 * transaction: every item whose origin it is goes, with what was scheduled for it (an item that also
 * occurs elsewhere moves to its earliest remaining occurrence, which is the plugin's rule).
 */
export async function reconcileDeleted(
	deps: IndexerDeps,
	tx: Transaction,
	protocolId: string,
): Promise<void> {
	await lockIndexing(tx, protocolId);
	const registry = await deps.registry();
	await reconcile(
		registry,
		parse("", registry.parseOptions),
		await deps.context(),
		protocolId,
	);
}

const RETRY = {
	limit: 5,
	delaySeconds: 60,
	backoff: true,
	maxDelaySeconds: 3600,
} as const;

/** The data of the compile job. `waitUntil` is set once the job waits for a pause: the instant it stops waiting. */
type CompileJob = { protocolId: string; waitUntil?: string };

/** Whether somebody has typed in the protocol within the last `COMPILE_PAUSE`. */
async function isTyping(
	{ database }: IndexerDeps,
	protocolId: string,
	now: Temporal.Instant,
): Promise<boolean> {
	const newest = await database.query.documentUpdate.findFirst({
		columns: { createdAt: true },
		where: { protocolId, actorKind: "user" },
		orderBy: { id: "desc" },
	});
	return (
		newest !== undefined &&
		Temporal.Instant.compare(newest.createdAt.add(COMPILE_PAUSE), now) > 0
	);
}

/**
 * The compile job, keyed by protocol: a second request while one is queued is dropped. While people type it
 * queues itself again, for at most `COMPILE_MAX_WAIT`, so that an ID is not written into an unfinished line.
 */
export function compileJobs(
	deps: IndexerDeps,
	jobs: () => Pick<Jobs, "enqueue">,
	clock: () => Temporal.Instant = () => Temporal.Now.instant(),
): JobDefinition[] {
	return [
		{
			name: COMPILE_JOB,
			keyed: true,
			retry: RETRY,
			handler: async (data) => {
				const { protocolId, waitUntil } = data as CompileJob;
				const now = clock();
				const end = waitUntil
					? Temporal.Instant.from(waitUntil)
					: now.add(COMPILE_MAX_WAIT);
				if (
					Temporal.Instant.compare(now, end) < 0 &&
					(await isTyping(deps, protocolId, now))
				) {
					await jobs().enqueue(
						COMPILE_JOB,
						{ protocolId, waitUntil: end.toString() },
						{ singletonKey: protocolId, delay: COMPILE_PAUSE },
					);
					return;
				}
				await compileProtocol(deps, protocolId);
			},
		},
	];
}

/** Queues the compile of a protocol in the caller's transaction (once per protocol while queued). */
export function enqueueCompile(
	jobs: Pick<Jobs, "enqueue">,
	tx: Transaction,
	protocolId: string,
): Promise<string | null> {
	return jobs.enqueue(
		COMPILE_JOB,
		{ protocolId },
		{ tx, singletonKey: protocolId },
	);
}
