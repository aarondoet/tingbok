/*
 * The print jobs of `builtin:printer`: queueing (in the caller's transaction), sending once (a
 * compare-and-set from `queued`), polling until the printer reports a final state, and the ambiguity
 * rule. Every dependency is passed in, so the rules are tested against the real database with fakes for
 * the printer and the files.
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
import { JOB_STATE, newRequestId } from "./ipp.ts";
import {
	getJobAttributesRequest,
	getPrinterAttributesRequest,
	isSuccess,
	jobStateOf,
	printerJobIdOf,
	printerSummaryOf,
	printJobRequest,
	responseOf,
	type PrinterSummary,
} from "./requests.ts";
import type { PrintOptions } from "./options.ts";
import { FINAL_STATES, printJob, type PrintJobState } from "./schema.ts";
import { IppSendError } from "./transport.ts";

/** The attempts a job gets before a refused send is final: the queue's five retries and the first try. */
export const MAX_SEND_ATTEMPTS = 6;
/** How long a job may wait for a final state from the printer before it is unknown. */
export const POLL_TIMEOUT = Temporal.Duration.from({ hours: 24 });
/** The delay before the first poll, and between polls. */
export const POLL_INTERVAL = Temporal.Duration.from({ seconds: 30 });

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
	/** Posts an IPP message to a printer (`transport.ts`). */
	send(uri: string, body: Uint8Array): Promise<Uint8Array>;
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
			actor?: { kind: "user" | "token" | "system" | "anonymous"; id?: string };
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

/** A printer as the settings hold it. */
export type PrinterRef = { id: string; name: string; uri: string };

export type JobRow = typeof printJob.$inferSelect;

/** The stored form of an instant: ISO text in UTC with milliseconds, ordered as text. */
export function isoOf(instant: Temporal.Instant): string {
	return instant.toString({ smallestUnit: "millisecond" });
}

/** The state a printer's `job-state` names as a final one, or `undefined` for a job still running. */
export function finalStateOf(jobState: number): PrintJobState | undefined {
	if (jobState === JOB_STATE.completed) return "completed";
	if (jobState === JOB_STATE.aborted) return "aborted";
	if (jobState === JOB_STATE.canceled) return "canceled";
	return undefined;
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
				...(input.requestedBy !== undefined
					? { actor: { kind: "user" as const, id: input.requestedBy } }
					: {}),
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
	change: { state: PrintJobState; error?: string; printerJobId?: number },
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
				...(change.printerJobId !== undefined
					? { printerJobId: change.printerJobId }
					: {}),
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
	error?: string,
): Promise<void> {
	const fileKey = await setState(deps, jobId, {
		state,
		...(error !== undefined ? { error } : {}),
	});
	await removeDocument(deps, fileKey);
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
		await finish(deps, jobId, "failed", "The document is no longer stored");
		return;
	}
	try {
		const reply = responseOf(
			await deps.send(
				row.printerUri,
				printJobRequest({
					printerUri: row.printerUri,
					requestingUser: row.requestedBy ?? "tingbok",
					jobName: row.jobName,
					options: row.options as PrintOptions,
					document,
					requestId: newRequestId(),
				}),
			),
		);
		if (reply === undefined) {
			// The printer answered something that is not IPP: it may have printed the job.
			await finish(deps, jobId, "unknown", "The printer's reply is not IPP");
			return;
		}
		if (!isSuccess(reply)) {
			await finish(
				deps,
				jobId,
				"failed",
				`The printer refused the job (status ${reply.code.toString(16)})`,
			);
			return;
		}
		const printerJobId = printerJobIdOf(reply);
		if (printerJobId === undefined) {
			await finish(deps, jobId, "unknown", "The printer named no job");
			return;
		}
		const state = jobStateOf(reply);
		const final = state === undefined ? undefined : finalStateOf(state);
		if (final !== undefined) {
			await removeDocument(
				deps,
				await setState(deps, jobId, { state: final, printerJobId }),
			);
			return;
		}
		await setState(deps, jobId, { state: "submitted", printerJobId });
		await deps.enqueue("poll", jobId, deps.now().add(POLL_INTERVAL));
	} catch (error) {
		if (error instanceof IppSendError && error.beforeSend) {
			if (row.attempts >= MAX_SEND_ATTEMPTS) {
				await finish(deps, jobId, "failed", error.message);
				return;
			}
			await deps.db
				.update(printJob)
				.set({
					state: "queued",
					lastError: error.message,
					updatedAt: isoOf(deps.now()),
				})
				.where(eq(printJob.id, jobId));
			// Thrown, so that the queue retries the send after its delay.
			throw error;
		}
		await finish(
			deps,
			jobId,
			"unknown",
			error instanceof Error ? error.message : "The connection was lost",
		);
	}
}

/**
 * Asks the printer for a submitted job's state and records a final one. Polling only reads, so a failed
 * poll polls again; a job without a final state after the poll timeout is unknown.
 */
export async function poll(deps: Deps, jobId: string): Promise<void> {
	const row = await jobRow(deps, jobId);
	if (
		row === undefined ||
		row.state !== "submitted" ||
		row.printerJobId === null
	)
		return;
	const expired =
		deps
			.now()
			.since(Temporal.Instant.from(row.createdAt))
			.total({ unit: "millisecond" }) >
		POLL_TIMEOUT.total({ unit: "millisecond" });
	let state: number | undefined;
	try {
		const reply = responseOf(
			await deps.send(
				row.printerUri,
				getJobAttributesRequest({
					printerUri: row.printerUri,
					requestingUser: row.requestedBy ?? "tingbok",
					printerJobId: row.printerJobId,
					requestId: newRequestId(),
				}),
			),
		);
		state = reply === undefined ? undefined : jobStateOf(reply);
	} catch {
		state = undefined;
	}
	const final = state === undefined ? undefined : finalStateOf(state);
	if (final !== undefined) {
		await finish(deps, jobId, final);
		return;
	}
	if (expired) {
		await finish(
			deps,
			jobId,
			"unknown",
			"The printer named no final state in time",
		);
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

/** Asks a printer for its attributes: the "test connection" of the administration. */
export async function testConnection(
	send: Deps["send"],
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
