/*
 * Publishing and unpublishing (P7-4, SPEC 10.5). `publishProtocol` runs the steps of the flow in
 * order: the `protocol.before-publish` hooks, the compile, the lint gate, the compare-and-set
 * `draft → publishing` (rooms turn read-only on every instance), the final text under the protocol's
 * exclusive lock, the PDFs, their storage, and one transaction that commits the status, the frozen
 * copies, the export rows, the files, the `publish` version, the audit entry and the events. Any
 * failure after the status flip puts the protocol back to `draft` in a transaction of its own and
 * leaves the pending files for the cleanup job; a crash leaves `publishing`, which the recovery job
 * reverts after a timeout. The test hook `checkpoint` is called before each step, so a test can end
 * the flow there.
 */
import { and, eq, sql } from "drizzle-orm";
import type { Diagnostic } from "@tingbok/plugin-sdk";
import { blocksPublish } from "#lib/syntax/diagnostics.ts";
import type { ParseOptions } from "#lib/syntax/parse.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { auditProtocolStatusChanged } from "../audit/core.ts";
import { emit } from "../outbox/index.ts";

import type { AuditActor, AuditRequest } from "../audit/log.ts";
import type { Database, Transaction } from "../db/client.ts";
import { protocol, protocolExport } from "../db/schema/index.ts";
import { raise } from "../errors.ts";
import { runBefore, type CoreHooks } from "../hook-points.ts";
import { compileProtocol } from "../indexer/compile.ts";
import type { IndexerDeps } from "../indexer/index.ts";
import { invalidateTypeAccess } from "../permissions/index.ts";
import {
	freezeText,
	lockProtocolExclusive,
	readFinalText,
	unfreezeText,
	type FinalText,
} from "../protocol-access/frozen.ts";
import type { JobDefinition } from "../jobs/types.ts";
import { stageUpload } from "../storage/stage.ts";
import {
	abandonReservation,
	commitStoredFile,
	markStoredFileDeleting,
	type StagedFile,
	type StoredFileDeps,
} from "../storage/stored-file.ts";
import { changeStatus } from "./status.ts";

export const PUBLISH_STEPS = [
	"before-publish",
	"compile",
	"gate",
	"lock",
	"read",
	"render",
	"write",
	"commit",
] as const;
export type PublishStep = (typeof PUBLISH_STEPS)[number];

/** A stored export that is rendered by the pool: the PDF and the template version it used. */
export type RenderedPdf = { bytes: Uint8Array; templateVersion: number };

export type PublishDeps = {
	database: Database;
	hooks: CoreHooks;
	indexer: IndexerDeps;
	stored: StoredFileDeps;
	parseOptions: ParseOptions;
	/** The diagnostics of the full text, after the suppression pass. */
	lint: (text: string, protocolId: string) => Promise<readonly Diagnostic[]>;
	/** Renders the protocol's PDF of one version from the frozen text. */
	renderProtocol: (input: {
		protocolId: string;
		text: string;
		version: "public" | "internal";
	}) => Promise<RenderedPdf>;
	/** Renders a plugin's extra export from its HTML body. */
	renderExtra: (input: {
		protocolId: string;
		html: string;
	}) => Promise<RenderedPdf>;
	clock?: () => Temporal.Instant;
	checkpoint?: (step: PublishStep) => void | Promise<void>;
};

export type PublishChange = {
	actor: AuditActor;
	request?: AuditRequest;
	expectedVersion?: number;
};

export type PublishBlockers = {
	/** The unsuppressed errors and every critical diagnostic. */
	blockers: Diagnostic[];
	/** The errors a suppression takes effect on. */
	suppressed: Diagnostic[];
};

/** Splits a lint result into what blocks publishing and the suppressed errors. */
export function gateOf(diagnostics: readonly Diagnostic[]): PublishBlockers {
	return {
		blockers: diagnostics.filter((d) => blocksPublish(d)),
		suppressed: diagnostics.filter(
			(d) => d.level === "error" && d.suppression !== undefined,
		),
	};
}

const now = (deps: { clock?: () => Temporal.Instant }) =>
	(deps.clock ?? (() => Temporal.Now.instant()))();

/** Reverts a `publishing` protocol to `draft` in a transaction of its own; false when it was not publishing. */
export async function failBack(
	deps: Pick<PublishDeps, "database" | "hooks" | "clock">,
	protocolId: string,
	actor: AuditActor,
	request?: AuditRequest,
): Promise<boolean> {
	return deps.database.transaction(async (tx) => {
		// raw-sql: the version moves on with every change, in the same statement as the status.
		const rows = await tx
			.update(protocol)
			.set({
				status: "draft",
				updatedAt: now(deps),
				version: sql`${protocol.version} + 1`,
			})
			.where(
				and(eq(protocol.id, protocolId), eq(protocol.status, "publishing")),
			)
			.returning({ version: protocol.version });
		if (rows.length === 0) return false;
		await auditProtocolStatusChanged(
			tx,
			{
				actor,
				protocolId,
				before: { status: "publishing" },
				after: { status: "draft", reason: "publish-failed" },
				...(request ? { request } : {}),
			},
			deps.clock,
		);
		await deps.hooks.run(
			"protocol.status-change",
			{ protocolId, from: "publishing", to: "draft" },
			{ tx },
		);
		await invalidateTypeAccess(tx);
		return true;
	});
}

/** The files this publish stages: one per stored export. */
type Staged = {
	kind: string;
	access: "public" | "internal";
	templateVersion: number;
	file: StagedFile;
};

async function stagePdf(
	deps: PublishDeps,
	rendered: RenderedPdf,
	kind: string,
	access: "public" | "internal",
): Promise<Staged> {
	const bytes = rendered.bytes;
	const file = await stageUpload(deps.stored, {
		kind: "protocol-export",
		declaredMime: "application/pdf",
		body: (async function* () {
			yield bytes;
		})(),
		policy: { maxBytes: bytes.byteLength, mimeTypes: ["application/pdf"] },
	});
	return { kind, access, templateVersion: rendered.templateVersion, file };
}

/** The checks and the freeze of one publish, after the status is `publishing`. */
async function freeze(
	deps: PublishDeps,
	row: { id: string; typeId: string },
	version: number,
	change: PublishChange,
	staged: Staged[],
): Promise<void> {
	const step = async (name: PublishStep) => deps.checkpoint?.(name);
	await step("lock");
	const final: FinalText = await deps.database.transaction(async (tx) => {
		// Waits for the appends in flight; the status already refuses new ones.
		await lockProtocolExclusive(tx, row.id);
		return readFinalText(tx, row.id, deps.parseOptions);
	});
	await step("read");
	const compiled = await deps.database.query.protocol.findFirst({
		columns: { compiledUpToId: true },
		where: { id: row.id },
	});
	// The compile above recorded its watermark, so the row and the watermark exist.
	if (final.upToId > compiled!.compiledUpToId!) raise("publish-changed");

	await step("render");
	const pdfs: {
		kind: string;
		access: "public" | "internal";
		r: RenderedPdf;
	}[] = [];
	pdfs.push({
		kind: "protocol",
		access: "public",
		r: await deps.renderProtocol({
			protocolId: row.id,
			text: final.text,
			version: "public",
		}),
	});
	if (final.hasInternal) {
		pdfs.push({
			kind: "protocol",
			access: "internal",
			r: await deps.renderProtocol({
				protocolId: row.id,
				text: final.text,
				version: "internal",
			}),
		});
	}
	const extra = await runBefore(deps.hooks, "export.publish.extra", {
		protocolId: row.id,
		typeId: row.typeId,
		extras: [] as { kind: string; filename: string; html: string }[],
	});
	for (const item of extra.extras ?? []) {
		pdfs.push({
			kind: item.kind,
			access: "public",
			r: await deps.renderExtra({ protocolId: row.id, html: item.html }),
		});
	}

	await step("write");
	for (const pdf of pdfs) {
		staged.push(await stagePdf(deps, pdf.r, pdf.kind, pdf.access));
	}

	await step("commit");
	await deps.database.transaction(async (tx) => {
		const at = now(deps);
		const newVersion = await freezeText(tx, {
			protocolId: row.id,
			version,
			final,
			userId: change.actor.kind === "user" ? change.actor.id : null,
			now: at,
		});
		if (newVersion === undefined) raise("publish-changed");
		for (const item of staged) {
			await tx.insert(protocolExport).values({
				protocolId: row.id,
				kind: item.kind,
				access: item.access,
				fileId: item.file.id,
				templateVersion: item.templateVersion,
				createdAt: at,
			});
			await commitStoredFile(tx, item.file);
		}
		await auditProtocolStatusChanged(
			tx,
			{
				actor: change.actor,
				protocolId: row.id,
				before: { status: "publishing" },
				after: { status: "published", version: newVersion },
				...(change.request ? { request: change.request } : {}),
			},
			deps.clock,
		);
		await emit(tx, {
			name: "core:protocol.published",
			payload: { protocolId: row.id },
		});
		await deps.hooks.run(
			"protocol.publish",
			{ protocolId: row.id, typeId: row.typeId },
			{ tx },
		);
		await deps.hooks.run(
			"protocol.status-change",
			{ protocolId: row.id, from: "publishing", to: "published" },
			{ tx },
		);
		await invalidateTypeAccess(tx);
	});
}

/**
 * Publishes a `draft` protocol. Raises `invalid-transition` unless it is a draft, `protocol-changed`
 * when `expectedVersion` is stale or another publish won, `publish-blocked` when the lint gate has
 * blockers and `publish-changed` when the text moved on after the compile. After the status flip every
 * failure leaves the protocol a `draft`.
 */
export async function publishProtocol(
	deps: PublishDeps,
	protocolId: string,
	change: PublishChange,
): Promise<void> {
	const step = async (name: PublishStep) => deps.checkpoint?.(name);
	const row = await deps.database.query.protocol.findFirst({
		columns: { id: true, typeId: true, status: true, version: true },
		where: { id: protocolId },
	});
	if (!row) raise("protocol-not-found");
	if (row.status !== "draft") raise("invalid-transition");
	if (
		change.expectedVersion !== undefined &&
		change.expectedVersion !== row.version
	) {
		raise("protocol-changed");
	}

	await step("before-publish");
	await runBefore(deps.hooks, "protocol.before-publish", {
		protocolId,
		typeId: row.typeId,
	});
	await step("compile");
	const compiled = await compileProtocol(deps.indexer, protocolId, {
		actor: change.actor,
		...(change.request ? { request: change.request } : {}),
		...(deps.clock ? { clock: deps.clock } : {}),
	});
	if (compiled.status !== "compiled") raise("invalid-transition");

	await step("gate");
	const text = await deps.database.transaction((tx) =>
		readFinalText(tx, protocolId, deps.parseOptions),
	);
	const { blockers } = gateOf(await deps.lint(text.text, protocolId));
	if (blockers.length > 0) raise("publish-blocked");
	await runBefore(deps.hooks, "protocol.publish", {
		protocolId,
		typeId: row.typeId,
	});

	// The compile moved neither the status nor the version, so the row's version is still current.
	const flipped = await deps.database.transaction(async (tx) => {
		const result = await changeStatus(tx, protocolId, "publishing", {
			hooks: deps.hooks,
			actor: change.actor,
			expectedVersion: row.version,
			...(change.request ? { request: change.request } : {}),
			...(deps.clock ? { clock: deps.clock } : {}),
		});
		await invalidateTypeAccess(tx);
		return result;
	});

	const staged: Staged[] = [];
	try {
		await freeze(deps, row, flipped.version, change, staged);
	} catch (caught) {
		for (const item of staged) {
			await abandonReservation(deps.stored, item.file.id).catch(() => {});
		}
		await failBack(deps, protocolId, change.actor, change.request);
		throw caught;
	}
}

/**
 * Unpublishes a published protocol in the caller's transaction: back to `draft`, the frozen copies
 * dropped, every export marked `deleting`, with audit and events.
 */
export async function unpublishProtocol(
	tx: Transaction,
	protocolId: string,
	change: PublishChange & {
		hooks: CoreHooks;
		clock?: () => Temporal.Instant;
	},
): Promise<void> {
	const row = await tx.query.protocol.findFirst({
		columns: { id: true, typeId: true, status: true, version: true },
		where: { id: protocolId },
	});
	if (!row) raise("protocol-not-found");
	if (row.status !== "published") raise("invalid-transition");
	if (
		change.expectedVersion !== undefined &&
		change.expectedVersion !== row.version
	) {
		raise("protocol-changed");
	}
	await runBefore(change.hooks, "protocol.unpublish", {
		protocolId,
		typeId: row.typeId,
	});
	const at = now(change);
	if ((await unfreezeText(tx, protocolId, row.version, at)) === undefined) {
		raise("protocol-changed");
	}
	const exports = await tx.query.protocolExport.findMany({
		columns: { id: true, fileId: true },
		where: { protocolId },
	});
	for (const item of exports) await markStoredFileDeleting(tx, item.fileId, at);
	await tx
		.delete(protocolExport)
		.where(eq(protocolExport.protocolId, protocolId));
	await auditProtocolStatusChanged(
		tx,
		{
			actor: change.actor,
			protocolId,
			before: { status: "published" },
			after: { status: "draft", reason: "unpublished" },
			...(change.request ? { request: change.request } : {}),
		},
		change.clock,
	);
	await emit(tx, {
		name: "core:protocol.unpublished",
		payload: { protocolId },
	});
	await change.hooks.run(
		"protocol.unpublish",
		{ protocolId, typeId: row.typeId },
		{ tx },
	);
	await change.hooks.run(
		"protocol.status-change",
		{ protocolId, from: "published", to: "draft" },
		{ tx },
	);
	await invalidateTypeAccess(tx);
}

/** A `publishing` row older than this is reverted by the recovery job. */
export const PUBLISH_TIMEOUT = Temporal.Duration.from({ minutes: 10 });
export const PUBLISH_RECOVERY_JOB = "core:protocols/publish-recovery";
export const PUBLISH_RECOVERY_CRON = "*/5 * * * *";

/** Reverts the protocols stuck in `publishing` for longer than `timeout`; resolves with how many. */
export async function recoverStalePublishing(
	deps: Pick<PublishDeps, "database" | "hooks" | "clock">,
	timeout: Temporal.Duration = PUBLISH_TIMEOUT,
): Promise<number> {
	const cutoff = now(deps).subtract(timeout);
	const stale = await deps.database.query.protocol.findMany({
		columns: { id: true },
		where: { status: "publishing", updatedAt: { lte: cutoff } },
	});
	let reverted = 0;
	for (const { id } of stale) {
		if (await failBack(deps, id, { kind: "system" })) reverted += 1;
	}
	return reverted;
}

/** The recovery job: scheduled, idempotent (a row that is no longer `publishing` is skipped). */
export function publishJobs(
	deps: Pick<PublishDeps, "database" | "hooks">,
	tz: string,
): JobDefinition[] {
	return [
		{
			name: PUBLISH_RECOVERY_JOB,
			retry: {
				limit: 3,
				delaySeconds: 60,
				backoff: true,
				maxDelaySeconds: 600,
			},
			handler: async () => {
				await recoverStalePublishing(deps);
			},
			schedule: { cron: PUBLISH_RECOVERY_CRON, tz },
		},
	];
}
