/*
 * The print jobs of `builtin:printer`: queueing (in the caller's transaction), sending once (a
 * compare-and-set from `queued`), polling until the printer reports a final state, and the ambiguity
 * rule. Every dependency is passed in, so the rules are tested against the real database with fakes for
 * the printer and the files.
 *
 * A printer is reached through its transport: IPP, or one another plugin registered (`types.ts`).
 *
 * The states (see `schema.ts`):
 *   queued --send--> submitting --accepted--> submitted --poll--> completed | aborted | canceled
 *   submitting --refused before it was sent (retried)--> queued; after the last attempt --> failed
 *   submitting --refused by the printer--> failed
 *   submitting --connection lost after it was sent--> unknown (never sent again automatically)
 *   submitted --no final state before the poll timeout--> unknown
 */
import { desc, eq } from "drizzle-orm";
import type { PluginDb } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { newRequestId } from "./ipp.ts";
import type { JobTransport, SendIpp } from "./ipp-transport.ts";
import {
	getPrinterAttributesRequest,
	isSuccess,
	printerSummaryOf,
	responseOf,
	type PrinterSummary,
} from "./requests.ts";
import type { PrintOptions } from "./options.ts";
import { printJob } from "./schema.ts";
import { FINAL_STATES, type PrintJobState } from "./states.ts";
import type { PrintOutcome, PrintProgress } from "./types.ts";

/** The attempts a job gets before a refused send is final: the queue's five retries and the first try. */
export const MAX_SEND_ATTEMPTS = 6;
/** How long a job may wait for a final state from the printer before it is unknown. */
export const POLL_TIMEOUT = Temporal.Duration.from({ hours: 24 });
/** The delay before the first poll, and between polls. */
export const POLL_INTERVAL = Temporal.Duration.from({ seconds: 30 });

/** Why a job waits while the plugin that connects its printer does not run. */
const TRANSPORT_MISSING =
	"The plugin that connects this printer is not running";

/** A transaction on the plugin's connection, as the actions and jobs receive it. */
export type Tx = PluginDb;

/** The services a job needs; the plugin passes its own context in. */
export type Deps = {
	db: PluginDb;
	storage: {
		put(
			key: string,
			data: Uint8Array,
			options?: { contentType?: string },
		): Promise<void>;
		get(key: string): Promise<Uint8Array | undefined>;
		delete(key: string): Promise<void>;
	};
	/** The transport with this key, IPP for null; undefined while the plugin that has it does not run. */
	transportOf(key: string | null): JobTransport | undefined;
	now(): Temporal.Instant;
	newId(): string;
	/** Records the job-queued point in the transaction; its after handler enqueues the send. */
	queued(tx: Tx, jobId: string): Promise<void>;
	audit(
		tx: Tx,
		entry: {
			action: string;
			subject?: string;
			data?: Record<string, unknown>;
		},
	): Promise<void>;
	/** Records the event of a final state in the transaction. */
	finished(
		tx: Tx,
		payload: { jobId: string; state: PrintJobState; protocolId?: string },
	): Promise<void>;
	/** Enqueues the next poll of a job, to run at `startAfter` (after the transaction that changed it). */
	enqueue(
		name: "poll",
		jobId: string,
		startAfter: Temporal.Instant,
	): Promise<void>;
};

/** A printer as the settings hold it; without a transport it is an IPP printer. */
export type PrinterRef = {
	id: string;
	name: string;
	uri: string;
	transport?: string;
};

export type JobRow = typeof printJob.$inferSelect;

/** The stored form of an instant: ISO text in UTC with milliseconds, ordered as text. */
export function isoOf(instant: Temporal.Instant): string {
	return instant.toString({ smallestUnit: "millisecond" });
}

/**
 * Queues a job: stores its document, then writes the row, the audit entry and the queued point in one
 * transaction. The document is removed again when the transaction does not commit.
 */
export async function queueJob(
	deps: Deps,
	input: {
		protocolId?: string;
		blockRef?: string;
		version?: "public" | "internal";
		printer: PrinterRef;
		requestedBy?: string;
		jobName: string;
		options: PrintOptions;
		document: Uint8Array;
	},
): Promise<string> {
	const jobId = deps.newId();
	const fileKey = `print/${jobId}.pdf`;
	await deps.storage.put(fileKey, input.document, {
		contentType: "application/pdf",
	});
	try {
		await deps.db.transaction(async (tx) => {
			const now = isoOf(deps.now());
			await tx.insert(printJob).values({
				id: jobId,
				protocolId: input.protocolId ?? null,
				blockRef: input.blockRef ?? null,
				version: input.version ?? null,
				printerId: input.printer.id,
				transport: input.printer.transport ?? null,
				printerUri: input.printer.uri,
				printerName: input.printer.name,
				requestedBy: input.requestedBy ?? null,
				jobName: input.jobName,
				options: input.options,
				fileKey,
				state: "queued",
				createdAt: now,
				updatedAt: now,
			});
			await deps.audit(tx, {
				action: "job.queued",
				subject: jobId,
				data: {
					printerId: input.printer.id,
					protocolId: input.protocolId ?? null,
				},
			});
			await deps.queued(tx, jobId);
		});
	} catch (error) {
		await removeDocument(deps, fileKey);
		throw error;
	}
	return jobId;
}

/** The job's row, or `undefined` when there is none. */
export async function jobRow(
	deps: Deps,
	jobId: string,
): Promise<JobRow | undefined> {
	const [row] = await deps.db
		.select()
		.from(printJob)
		.where(eq(printJob.id, jobId))
		.limit(1);
	return row;
}

/** Writes a job's state under the row lock, if the job is not final yet; returns the file to remove. */
async function setState(
	deps: Deps,
	jobId: string,
	change: { state: PrintJobState; error?: string; handle?: string },
): Promise<string | undefined> {
	return deps.db.transaction(async (tx) => {
		const [row] = await tx
			.select()
			.from(printJob)
			.where(eq(printJob.id, jobId))
			.for("update");
		if (
			row === undefined ||
			FINAL_STATES.includes(row.state as PrintJobState)
		) {
			return undefined;
		}
		const final = FINAL_STATES.includes(change.state);
		await tx
			.update(printJob)
			.set({
				state: change.state,
				lastError: change.error ?? null,
				...(change.handle === undefined
					? {}
					: row.transport === null
						? { printerJobId: Number(change.handle) }
						: { handle: change.handle }),
				...(final ? { fileKey: null } : {}),
				updatedAt: isoOf(deps.now()),
			})
			.where(eq(printJob.id, jobId));
		if (final) {
			await deps.audit(tx, { action: `job.${change.state}`, subject: jobId });
			await deps.finished(tx, {
				jobId,
				state: change.state,
				...(row.protocolId !== null ? { protocolId: row.protocolId } : {}),
			});
			return row.fileKey ?? undefined;
		}
		return undefined;
	});
}

/** Moves a job to a final state and removes the document it sent. */
async function finish(
	deps: Deps,
	jobId: string,
	state: PrintJobState,
	more: { error?: string; handle?: string } = {},
): Promise<void> {
	await removeDocument(deps, await setState(deps, jobId, { state, ...more }));
}

/**
 * Removes a job's document once the job is final. A removal that fails is ignored: the job's state is
 * already final, and the file is only left behind.
 */
async function removeDocument(
	deps: Deps,
	fileKey: string | undefined,
): Promise<void> {
	if (fileKey === undefined) return;
	await deps.storage.delete(fileKey).catch(() => undefined);
}

/**
 * Sends a queued job once. The compare-and-set from `queued` makes a second delivery a no-op. A refusal
 * before the request left retries the job (the error is thrown, so the queue retries it), until the last
 * attempt; a connection lost after the request was sent makes the job unknown and it is never sent again.
 */
export async function submit(deps: Deps, jobId: string): Promise<void> {
	// The row is locked while it is checked and claimed, so a second delivery finds it submitting.
	const row = await deps.db.transaction(async (tx) => {
		const [current] = await tx
			.select()
			.from(printJob)
			.where(eq(printJob.id, jobId))
			.for("update");
		if (current === undefined || current.state !== "queued") return undefined;
		const attempts = current.attempts + 1;
		await tx
			.update(printJob)
			.set({ state: "submitting", attempts, updatedAt: isoOf(deps.now()) })
			.where(eq(printJob.id, jobId));
		return { ...current, attempts };
	});
	if (row === undefined) return;

	const document =
		row.fileKey === null ? undefined : await deps.storage.get(row.fileKey);
	if (document === undefined) {
		await finish(deps, jobId, "failed", {
			error: "The document is no longer stored",
		});
		return;
	}
	let outcome: PrintOutcome;
	try {
		const transport = deps.transportOf(row.transport);
		outcome =
			transport === undefined
				? { state: "unreachable", reason: TRANSPORT_MISSING }
				: await transport.send({
						jobId,
						address: row.printerUri,
						jobName: row.jobName,
						...(row.requestedBy === null
							? {}
							: { requestedBy: row.requestedBy }),
						options: row.options as PrintOptions,
						document,
					});
	} catch (error) {
		// It may have printed the job before it failed.
		await finish(deps, jobId, "unknown", {
			error: error instanceof Error ? error.message : "The connection was lost",
		});
		return;
	}
	if (outcome.state === "printing") {
		await setState(deps, jobId, { state: "submitted", handle: outcome.handle });
		await deps.enqueue("poll", jobId, deps.now().add(POLL_INTERVAL));
	} else if (outcome.state === "refused") {
		await finish(deps, jobId, "failed", { error: outcome.reason });
	} else if (outcome.state !== "unreachable") {
		const { state, handle } = outcome;
		await finish(deps, jobId, state, handle === undefined ? {} : { handle });
	} else if (row.attempts >= MAX_SEND_ATTEMPTS) {
		await finish(deps, jobId, "failed", { error: outcome.reason });
	} else {
		await deps.db
			.update(printJob)
			.set({
				state: "queued",
				lastError: outcome.reason,
				updatedAt: isoOf(deps.now()),
			})
			.where(eq(printJob.id, jobId));
		// Thrown, so that the queue retries the send after its delay.
		throw new Error(outcome.reason);
	}
}

/** What the printer named the job, as its transport gave it; null before it accepted the job. */
const handleOf = ({ transport, printerJobId, handle }: JobRow) =>
	transport === null ? (printerJobId?.toString() ?? null) : handle;

/**
 * Asks the printer for a submitted job's state and records a final one. Polling only reads, so a failed
 * poll polls again; a job without a final state after the poll timeout is unknown.
 */
export async function poll(deps: Deps, jobId: string): Promise<void> {
	const row = await jobRow(deps, jobId);
	const handle = row === undefined ? null : handleOf(row);
	if (row === undefined || row.state !== "submitted" || handle === null) return;
	const expired =
		deps
			.now()
			.since(Temporal.Instant.from(row.createdAt))
			.total({ unit: "millisecond" }) >
		POLL_TIMEOUT.total({ unit: "millisecond" });
	let progress: PrintProgress | undefined;
	try {
		progress = await deps.transportOf(row.transport)?.status?.({
			jobId,
			address: row.printerUri,
			...(row.requestedBy === null ? {} : { requestedBy: row.requestedBy }),
			handle,
		});
	} catch {
		progress = undefined;
	}
	if (progress !== undefined && progress !== "printing") {
		await finish(deps, jobId, progress);
		return;
	}
	if (expired) {
		await finish(deps, jobId, "unknown", {
			error: "The printer named no final state in time",
		});
		return;
	}
	await deps.enqueue("poll", jobId, deps.now().add(POLL_INTERVAL));
}

/** The jobs a user queued, newest first. */
export function jobsOf(deps: Deps, userId: string): Promise<JobRow[]> {
	return deps.db
		.select()
		.from(printJob)
		.where(eq(printJob.requestedBy, userId))
		.orderBy(desc(printJob.createdAt))
		.limit(50);
}

/** Asks an IPP printer for its attributes: the "test connection" of the administration. */
export async function testConnection(
	send: SendIpp,
	printer: PrinterRef,
): Promise<PrinterSummary | undefined> {
	try {
		const reply = responseOf(
			await send(
				printer.uri,
				getPrinterAttributesRequest(printer.uri, newRequestId()),
			),
		);
		return reply === undefined || !isSuccess(reply)
			? undefined
			: printerSummaryOf(reply);
	} catch {
		return undefined;
	}
}
