/**
 * The frozen text of a protocol (P7-4). Publishing reads the final text under the protocol's exclusive
 * lock and writes the status, both frozen copies and the `publish` version in one transaction; unpublishing
 * clears the copies. Both live here because only this module touches the text columns (lint rule
 * `tingbok/no-protocol-text-reads`).
 */
import { and, eq } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { Temporal } from "#lib/time/temporal.ts";
import { redactInternal } from "#lib/syntax/access.ts";
import { parse, type ParseOptions } from "#lib/syntax/parse.ts";
import { protocolLockKey } from "../collab/keys.ts";
import type { Database, Transaction } from "../db/client.ts";
import { protocol } from "../db/schema/index.ts";
import { readDocument, SOURCE_TEXT } from "./document.ts";
import { saveCurrentVersion } from "./history.ts";

/** The text a publish freezes and the last update it covers. */
export type FinalText = {
	text: string;
	publicText: string;
	/** Whether the public text differs from the full one. */
	hasInternal: boolean;
	upToId: number;
};

/**
 * Takes the protocol's exclusive lock, which waits for every append in flight (appends hold it
 * shared until they commit), and keeps it until the transaction ends.
 */
export async function lockProtocolExclusive(
	tx: Transaction,
	protocolId: string,
): Promise<void> {
	// raw-sql: the protocol's exclusive advisory lock; Drizzle has no helper for pg_advisory_xact_lock.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${protocolLockKey(protocolId)}, 0))`,
	);
}

/** The current text with its public version and the newest update id. */
export async function readFinalText(
	reader: Database | Transaction,
	protocolId: string,
	options: ParseOptions,
): Promise<FinalText> {
	const { doc, upToId } = await readDocument(reader, protocolId);
	const text = doc.get(SOURCE_TEXT).toString();
	const publicText = redactInternal(text, parse(text, options));
	return { text, publicText, hasInternal: publicText !== text, upToId };
}

export type Freeze = {
	protocolId: string;
	/** The version the `publishing` row had when the text was read. */
	version: number;
	final: FinalText;
	userId: string | null;
	now: Temporal.Instant;
};

/**
 * Commits the freeze in the caller's transaction, under the exclusive lock: compare-and-set
 * `publishing → published` (a lost race or a text that moved on since it was read returns
 * `undefined`), both copies, `published_at/by`, and the `publish` version. Resolves with the new
 * row version.
 */
export async function freezeText(
	tx: Transaction,
	freeze: Freeze,
): Promise<number | undefined> {
	await lockProtocolExclusive(tx, freeze.protocolId);
	const { upToId } = await readDocument(tx, freeze.protocolId);
	if (upToId !== freeze.final.upToId) return undefined;
	const rows = await tx
		.update(protocol)
		.set({
			status: "published",
			version: freeze.version + 1,
			updatedAt: freeze.now,
			publishedAt: freeze.now,
			publishedBy: freeze.userId,
			publishedMarkdown: freeze.final.text,
			publishedMarkdownPublic: freeze.final.publicText,
		})
		.where(
			and(
				eq(protocol.id, freeze.protocolId),
				eq(protocol.status, "publishing"),
				eq(protocol.version, freeze.version),
			),
		)
		.returning({ version: protocol.version });
	if (rows.length === 0) return undefined;
	await saveCurrentVersion(tx, {
		protocolId: freeze.protocolId,
		kind: "publish",
		...(freeze.userId === null ? {} : { createdBy: freeze.userId }),
	});
	return rows[0]!.version;
}

/**
 * Returns a published protocol to `draft` and drops its frozen copies, in the caller's transaction
 * (compare-and-set on the version). Resolves with the new version, or `undefined` when it lost.
 */
export async function unfreezeText(
	tx: Transaction,
	protocolId: string,
	version: number,
	now: Temporal.Instant,
): Promise<number | undefined> {
	const rows = await tx
		.update(protocol)
		.set({
			status: "draft",
			version: version + 1,
			updatedAt: now,
			publishedAt: null,
			publishedBy: null,
			publishedMarkdown: null,
			publishedMarkdownPublic: null,
		})
		.where(
			and(
				eq(protocol.id, protocolId),
				eq(protocol.status, "published"),
				eq(protocol.version, version),
			),
		)
		.returning({ version: protocol.version });
	return rows[0]?.version;
}
