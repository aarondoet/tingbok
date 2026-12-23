/*
 * The life of an instance export (ADR 0073), in the table `instance_export`: requested (one at a time), built
 * by a job, downloaded once, or expired. Every change is a compare-and-set on the row, so it holds with any
 * number of instances.
 */
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, eq, gt, inArray, lt, lte, or } from "drizzle-orm";
import { auditInstanceExport } from "../audit/core.ts";
import type { AuditRequest } from "../audit/log.ts";
import type { Database, Transaction } from "../db/client.ts";
import { type EXPORT_STATES, instanceExport } from "../db/schema/index.ts";
import { uuidv7 } from "../db/uuid.ts";
import { raise } from "../errors.ts";
import type { EnqueueOptions, JobName, JobRun } from "../jobs/types.ts";
import { type Logger, logger } from "../log.ts";
import { StorageNotFoundError } from "../storage/errors.ts";
import { stageFile } from "../storage/stage.ts";
import {
	abandonReservation,
	commitStoredFile,
	markStoredFileDeleting,
	type StoredFileDeps,
} from "../storage/stored-file.ts";
import type { Temporal } from "#lib/time/temporal.ts";
import { type InstanceZipDeps, writeInstanceZip } from "./instance-zip.ts";
import { createZip } from "./zip.ts";

export type ExportState = (typeof EXPORT_STATES)[number];

/** The job that builds an export. */
export const EXPORT_RUN_JOB = "core:export/run" satisfies JobName;

/** Retries after a failed attempt; the export is failed after the last one. */
export const EXPORT_RETRIES = 2;
/** The longest an attempt may take. */
export const EXPORT_TIMEOUT_SECONDS = 6 * 3600;

/** How long an unused export stays available. */
const AVAILABLE_HOURS = 24;
/** An export that has not finished this long after its request is failed. */
const UNFINISHED_HOURS = 24;
/** Finished rows are kept this long for the page's list. */
const KEPT_HOURS = 30 * 24;
/** A download's claim ends this long after its last sign of life. */
const LEASE_MINUTES = 5;
/** A running download extends its claim this often, at most. */
const EXTEND_AFTER_SECONDS = 60;
/** The rows the page lists. */
const LISTED = 10;

const ACTIVE = ["queued", "running"] as const;
const FINAL = ["downloaded", "expired", "failed"] as const;

export type Enqueue = (
	name: JobName,
	data: object,
	options?: EnqueueOptions,
) => Promise<string | null>;

/** An export as the page lists it. */
export type ExportView = {
	id: string;
	state: ExportState;
	requestedBy: string | null;
	requestedAt: Temporal.Instant;
	expiresAt: Temporal.Instant | null;
	/** Bytes, while there is a file. */
	size: number | null;
};

/** The latest exports, newest first. */
export async function listExports(database: Database): Promise<ExportView[]> {
	const rows = await database.query.instanceExport.findMany({
		with: { file: true, requester: { columns: { name: true } } },
		orderBy: { requestedAt: "desc", id: "desc" },
		limit: LISTED,
	});
	return rows.map((row) => ({
		id: row.id,
		state: row.state,
		requestedBy: row.requester?.name ?? null,
		requestedAt: row.requestedAt,
		expiresAt: row.file === null ? null : row.expiresAt,
		size: row.file?.size ?? null,
	}));
}

/** Requests an export; `undefined` when one is already waiting or running. */
export async function requestExport(
	tx: Transaction,
	deps: { enqueue: Enqueue; clock: () => Temporal.Instant },
	{ userId, request }: { userId: string; request: AuditRequest },
): Promise<string | undefined> {
	const [row] = await tx
		.insert(instanceExport)
		.values({ requestedBy: userId, requestedAt: deps.clock() })
		.onConflictDoNothing()
		.returning({ id: instanceExport.id });
	if (row === undefined) return undefined;
	await deps.enqueue(EXPORT_RUN_JOB, { exportId: row.id }, { tx });
	await auditInstanceExport(
		tx,
		{ action: "requested", exportId: row.id, userId, request },
		deps.clock,
	);
	return row.id;
}

export type RunDeps = {
	zip: InstanceZipDeps;
	files: StoredFileDeps;
	clock: () => Temporal.Instant;
	log?: Pick<Logger, "info" | "warn">;
};

/**
 * Builds an export (the job's handler). Delivered at least once: an attempt takes the row over from an earlier
 * one with its own `run_id`, and only the latest attempt's file is committed.
 */
export async function runExport(
	deps: RunDeps,
	{ exportId }: { exportId: string },
	run: Pick<JobRun, "attempt">,
): Promise<void> {
	const { database } = deps.files;
	const runId = uuidv7(deps.clock);
	const taken = await database
		.update(instanceExport)
		.set({ state: "running", runId })
		.where(
			and(
				eq(instanceExport.id, exportId),
				inArray(instanceExport.state, [...ACTIVE]),
			),
		)
		.returning({ id: instanceExport.id });
	if (taken.length === 0) return;
	const mine = and(
		eq(instanceExport.id, exportId),
		eq(instanceExport.state, "running"),
		eq(instanceExport.runId, runId),
	);
	try {
		await build(deps, exportId, mine);
	} catch (error) {
		if (run.attempt >= EXPORT_RETRIES) {
			await database
				.update(instanceExport)
				.set({ state: "failed", finishedAt: deps.clock() })
				.where(mine);
		}
		throw error;
	}
}

/** Writes the archive to a scratch file, stores it and commits it with the row. */
async function build(
	{ zip: contents, files, clock, log = logger }: RunDeps,
	exportId: string,
	mine: ReturnType<typeof and>,
): Promise<void> {
	const scratch = await mkdtemp(join(tmpdir(), "tingbok-export-"));
	try {
		const path = join(scratch, "export.zip");
		const zip = createZip(clock());
		const digest = createHash("sha256");
		let size = 0;
		const measure = new Transform({
			transform(chunk: Buffer, _encoding, done) {
				digest.update(chunk);
				size += chunk.byteLength;
				done(null, chunk);
			},
		});
		const [manifest] = await Promise.all([
			writeInstanceZip(contents, zip, clock()).catch((error: Error) => {
				zip.fail(error);
				throw error;
			}),
			pipeline(zip.output, measure, createWriteStream(path)),
		]);
		if (manifest.missingFiles.length > 0) {
			log.warn(
				{ exportId, missing: manifest.missingFiles.length },
				"An instance export lacks files that are missing from storage",
			);
		}
		// The upload of a large file may outlast the usual grace period of a reservation.
		const deps: StoredFileDeps = {
			...files,
			pendingGraceSeconds: Math.max(
				files.pendingGraceSeconds,
				EXPORT_TIMEOUT_SECONDS,
			),
		};
		const staged = await stageFile(deps, {
			kind: "instance-export",
			mime: "application/zip",
			path,
			size,
			sha256: digest.digest("hex"),
		});
		const committed = await files.database.transaction(async (tx) => {
			const now = clock();
			const rows = await tx
				.update(instanceExport)
				.set({
					state: "ready",
					fileId: staged.id,
					finishedAt: now,
					expiresAt: now.add({ hours: AVAILABLE_HOURS }),
				})
				.where(mine)
				.returning({ id: instanceExport.id });
			if (rows.length === 0) return false;
			await commitStoredFile(tx, staged);
			return true;
		});
		if (committed) {
			log.info({ exportId, size }, "An instance export is ready");
		} else {
			// A later attempt took over, or the export was given up.
			await abandonReservation(files, staged.id);
		}
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
}

export type DownloadDeps = {
	files: StoredFileDeps;
	clock: () => Temporal.Instant;
};

export type ExportDownload = {
	body: ReadableStream<Uint8Array>;
	size: number;
	/** The day the export was finished, for the file's name. */
	finishedAt: Temporal.Instant;
};

/**
 * Claims an export for one download and answers its bytes. The export is used up when the last byte was
 * handed over; a download that breaks before gives the claim back.
 */
export async function downloadExport(
	{ files, clock }: DownloadDeps,
	{
		exportId,
		userId,
		request,
	}: { exportId: string; userId: string; request: AuditRequest },
): Promise<ExportDownload> {
	const { database, storage } = files;
	const claimId = uuidv7(clock);
	const audit = (tx: Transaction, action: "download-started" | "downloaded") =>
		auditInstanceExport(tx, { action, exportId, userId, request }, clock);
	const lease = () => clock().add({ minutes: LEASE_MINUTES });
	const mine = and(
		eq(instanceExport.id, exportId),
		eq(instanceExport.claimId, claimId),
	);

	const claimed = await database.transaction(async (tx) => {
		const now = clock();
		const [row] = await tx
			.update(instanceExport)
			.set({ state: "downloading", claimId, claimUntil: lease() })
			.where(
				and(
					eq(instanceExport.id, exportId),
					gt(instanceExport.expiresAt, now),
					or(
						eq(instanceExport.state, "ready"),
						and(
							eq(instanceExport.state, "downloading"),
							lte(instanceExport.claimUntil, now),
						),
					),
				),
			)
			.returning();
		if (row !== undefined) await audit(tx, "download-started");
		return row;
	});
	if (claimed === undefined) {
		const row = await database.query.instanceExport.findFirst({
			where: { id: exportId },
		});
		return raise(row === undefined ? "export-not-found" : "export-unavailable");
	}

	const release = async () => {
		await database
			.update(instanceExport)
			.set({ state: "ready", claimId: null, claimUntil: null })
			.where(mine);
	};
	// The state's checks guarantee both.
	const fileId = claimed.fileId!;
	const finishedAt = claimed.finishedAt!;
	let stored;
	try {
		const file = await database.query.storedFile.findFirst({
			where: { id: fileId },
		});
		stored = await storage.get(file!.storageKey);
	} catch (error) {
		await release();
		if (error instanceof StorageNotFoundError) raise("export-not-found");
		throw error;
	}

	let extendAt = clock().add({ seconds: EXTEND_AFTER_SECONDS });
	const body = observed(stored.body, {
		async progress() {
			if (clock().epochMilliseconds < extendAt.epochMilliseconds) return;
			extendAt = clock().add({ seconds: EXTEND_AFTER_SECONDS });
			const rows = await database
				.update(instanceExport)
				.set({ claimUntil: lease() })
				.where(mine)
				.returning({ id: instanceExport.id });
			if (rows.length === 0) throw new Error("The download lost its claim");
		},
		async done() {
			await database.transaction(async (tx) => {
				const rows = await tx
					.update(instanceExport)
					.set({
						state: "downloaded",
						fileId: null,
						claimId: null,
						claimUntil: null,
					})
					.where(mine)
					.returning({ id: instanceExport.id });
				// The claim lapsed and someone else downloads: their download uses the export up.
				if (rows.length === 0) return;
				await markStoredFileDeleting(tx, fileId, clock());
				await audit(tx, "downloaded");
			});
		},
		aborted: release,
	});
	return { body, size: stored.size, finishedAt };
}

/**
 * A stream that reports what became of it. It reads ahead nothing (a high-water mark of 0), so the end is
 * only reached after the reader took the last chunk.
 */
function observed(
	source: AsyncIterable<Uint8Array> & { destroy(): unknown },
	report: {
		progress(): Promise<void>;
		done(): Promise<void>;
		aborted(): Promise<void>;
	},
): ReadableStream<Uint8Array> {
	const chunks = source[Symbol.asyncIterator]();
	const abort = async () => {
		source.destroy();
		await report.aborted();
	};
	return new ReadableStream<Uint8Array>(
		{
			async pull(controller) {
				try {
					const next = await chunks.next();
					if (next.done) {
						await report.done();
						controller.close();
						return;
					}
					await report.progress();
					controller.enqueue(next.value);
				} catch (error) {
					await abort();
					controller.error(error);
				}
			},
			cancel: abort,
		},
		{ highWaterMark: 0 },
	);
}

/**
 * The cleanup (a scheduled job): claims that lapsed are given back, unused exports expire with their files,
 * exports that never finished are failed, and old rows go. Returns how many exports expired or failed.
 */
export async function cleanupExports(
	database: Database,
	clock: () => Temporal.Instant,
): Promise<{ expired: number; failed: number }> {
	return database.transaction(async (tx) => {
		const now = clock();
		await tx
			.update(instanceExport)
			.set({ state: "ready", claimId: null, claimUntil: null })
			.where(
				and(
					eq(instanceExport.state, "downloading"),
					lte(instanceExport.claimUntil, now),
				),
			);
		const due = await tx
			.select({ id: instanceExport.id, fileId: instanceExport.fileId })
			.from(instanceExport)
			.where(
				and(
					eq(instanceExport.state, "ready"),
					lte(instanceExport.expiresAt, now),
				),
			)
			.for("update");
		for (const { id, fileId } of due) {
			await tx
				.update(instanceExport)
				.set({ state: "expired", fileId: null })
				.where(eq(instanceExport.id, id));
			// A ready export has its file (a check constraint of the table).
			await markStoredFileDeleting(tx, fileId!, now);
		}
		const failed = await tx
			.update(instanceExport)
			.set({ state: "failed", finishedAt: now })
			.where(
				and(
					inArray(instanceExport.state, [...ACTIVE]),
					lt(
						instanceExport.requestedAt,
						now.subtract({ hours: UNFINISHED_HOURS }),
					),
				),
			)
			.returning({ id: instanceExport.id });
		await tx
			.delete(instanceExport)
			.where(
				and(
					inArray(instanceExport.state, [...FINAL]),
					lt(instanceExport.requestedAt, now.subtract({ hours: KEPT_HOURS })),
				),
			);
		return { expired: due.length, failed: failed.length };
	});
}
