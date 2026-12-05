/*
 * The audit log's CSV export (SPEC §10.6): every entry that matches the viewer's filter, oldest
 * last, streamed in batches so that a large log never sits in memory. Fields that a spreadsheet
 * would run as formulas are prefixed with an apostrophe.
 */
import type { Database } from "../db/client.ts";
import { type AuditFilter, auditWhere } from "./query.ts";

/** The columns of the export, in order. */
export const CSV_HEADER = [
	"seq",
	"at",
	"actor_kind",
	"actor_id",
	"action",
	"target_kind",
	"target_id",
	"metadata",
	"ip",
	"user_agent",
	"request_id",
	"prev_hash",
	"hash",
].join(",");

/** Entries read per batch. */
export const CSV_BATCH = 500;

/** One CSV field: quoted when it holds a separator, a quote or a line break; a formula is neutralised. */
export function csvField(value: unknown): string {
	if (value === null || value === undefined) return "";
	let text = typeof value === "string" ? value : String(value);
	if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
	return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** An audit entry as one CSV line (with its line break). */
export function csvLine(entry: {
	seq: number;
	at: { toString(): string };
	actorKind: string;
	actorId: string | null;
	action: string;
	targetKind: string | null;
	targetId: string | null;
	metadata: Record<string, unknown>;
	ip: string | null;
	userAgent: string | null;
	requestId: string | null;
	prevHash: string;
	hash: string;
}): string {
	return `${[
		entry.seq,
		entry.at.toString(),
		entry.actorKind,
		entry.actorId,
		entry.action,
		entry.targetKind,
		entry.targetId,
		JSON.stringify(entry.metadata),
		entry.ip,
		entry.userAgent,
		entry.requestId,
		entry.prevHash,
		entry.hash,
	]
		.map(csvField)
		.join(",")}\r\n`;
}

/**
 * The export as a byte stream: a byte-order mark (so spreadsheets read UTF-8), the header, then
 * the matching entries, newest first, read `CSV_BATCH` at a time.
 */
export function auditCsvStream(
	database: Database,
	filter: AuditFilter,
	zone: string,
): ReadableStream<Uint8Array> {
	const encoder = new TextEncoder();
	let before: number | undefined;
	let started = false;
	let finished = false;
	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			if (!started) {
				started = true;
				controller.enqueue(encoder.encode(`\uFEFF${CSV_HEADER}\r\n`));
				return;
			}
			if (finished) {
				controller.close();
				return;
			}
			const rows = await database.query.auditLog.findMany({
				where: auditWhere(filter, zone, before),
				orderBy: { seq: "desc" },
				limit: CSV_BATCH,
			});
			controller.enqueue(encoder.encode(rows.map(csvLine).join("")));
			if (rows.length < CSV_BATCH) finished = true;
			else before = rows.at(-1)!.seq;
		},
	});
}
