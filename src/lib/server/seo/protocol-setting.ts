/*
 * A protocol's "Search engines" setting (§10.9): a protocol setting, not part of the Markdown, so it
 * can change at any time, also after publishing. One transaction: the value, the audit entry
 * `core:protocol.indexing-changed` (before, after and the effective value) and the
 * `seo.indexing-changed` event.
 */
import { eq } from "drizzle-orm";
import {
	appendAudit,
	type AuditActor,
	type AuditRequest,
} from "../audit/log.ts";
import type { Transaction } from "../db/client.ts";
import { protocol } from "../db/schema/index.ts";
import type { CoreHooks } from "../hook-points.ts";
import { indexingOfRow } from "./protocol.ts";
import type { IndexingSetting } from "./indexing.ts";

export async function setProtocolIndexing(
	tx: Transaction,
	deps: { hooks: CoreHooks; instanceNoindex: boolean },
	input: {
		protocolId: string;
		value: IndexingSetting;
		actor: AuditActor;
		request?: AuditRequest;
	},
): Promise<"changed" | "unchanged" | "missing"> {
	const row = await tx.query.protocol.findFirst({
		columns: { id: true, typeId: true, indexing: true },
		where: { id: input.protocolId },
		with: { type: { columns: { indexing: true } } },
	});
	if (row === undefined) return "missing";
	if (row.indexing === input.value) return "unchanged";
	await tx
		.update(protocol)
		.set({ indexing: input.value })
		.where(eq(protocol.id, row.id));
	const effective = await indexingOfRow(
		deps,
		{ ...row, indexing: input.value },
		row.type.indexing,
	);
	await appendAudit(tx, {
		action: "core:protocol.indexing-changed",
		actor: input.actor,
		target: { kind: "protocol", id: row.id },
		metadata: {
			before: row.indexing,
			after: input.value,
			effective: effective.index ? "index" : "noindex",
			source: effective.source,
		},
		request: input.request,
	});
	await deps.hooks.run(
		"seo.indexing-changed",
		{ scope: "protocol", id: row.id },
		{ tx },
	);
	return "changed";
}
