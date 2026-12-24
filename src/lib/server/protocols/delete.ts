/*
 * Deleting a protocol (P6-8, ADR 0074): the row, its audit entry and the `protocol.delete` hook, in the
 * caller's transaction. The agenda items, attachments, exports and rule runs go with the row (they
 * cascade); the files of its attachments and exports are marked, and the cleanup job removes them.
 */
import { eq } from "drizzle-orm";
import type { AuditActor, AuditRequest } from "../audit/log.ts";
import { auditProtocolDeleted } from "../audit/core.ts";
import { emit } from "../outbox/index.ts";
import { markStoredFileDeleting } from "../storage/stored-file.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { Transaction } from "../db/client.ts";
import { protocol } from "../db/schema/index.ts";
import { raise } from "../errors.ts";
import { type CoreHooks, runBefore } from "../hook-points.ts";

export type DeleteChange = {
	hooks: CoreHooks;
	/** Reconciles the protocol's tracked items against an empty text (`reconcileDeleted`). */
	reconcile: (tx: Transaction, protocolId: string) => Promise<void>;
	actor: AuditActor;
	request?: AuditRequest;
	/** The version the caller saw; the deletion is refused with `protocol-changed` when it moved on. */
	expectedVersion?: number;
	clock?: () => Temporal.Instant;
};

/**
 * Deletes a protocol; false when there is none with this id. One that is being published is refused
 * (`invalid-transition`). A `protocol.delete` handler may veto (before anything changes); the `after`
 * event is recorded with the deletion.
 */
export async function deleteProtocol(
	tx: Transaction,
	protocolId: string,
	change: DeleteChange,
): Promise<boolean> {
	// The lock keeps a publication from starting meanwhile.
	const [row] = await tx
		.select({
			id: protocol.id,
			typeId: protocol.typeId,
			slug: protocol.slug,
			status: protocol.status,
			version: protocol.version,
			startsAtLocal: protocol.startsAtLocal,
		})
		.from(protocol)
		.where(eq(protocol.id, protocolId))
		.for("update");
	if (!row) return false;
	if (row.status === "publishing") raise("invalid-transition");
	if (
		change.expectedVersion !== undefined &&
		change.expectedVersion !== row.version
	) {
		raise("protocol-changed");
	}
	await runBefore(change.hooks, "protocol.delete", {
		protocolId,
		typeId: row.typeId,
	});
	// The items it originated go with it, with everything scheduled for them.
	await change.reconcile(tx, protocolId);
	const linked = {
		columns: { fileId: true },
		where: { protocolId },
	} as const;
	const files = [
		...(await tx.query.protocolAttachment.findMany(linked)),
		...(await tx.query.protocolExport.findMany(linked)),
	];
	const now = (change.clock ?? (() => Temporal.Now.instant()))();
	for (const { fileId } of files) await markStoredFileDeleting(tx, fileId, now);
	await tx.delete(protocol).where(eq(protocol.id, protocolId));
	await auditProtocolDeleted(tx, {
		actor: change.actor,
		protocolId,
		before: { typeId: row.typeId, slug: row.slug, status: row.status },
		request: change.request,
	});
	const type = await tx.query.meetingType.findFirst({
		where: { id: row.typeId },
	});
	// The row is gone when the event is delivered, so the event carries the facts its receiver needs.
	await emit(tx, {
		name: "core:protocol.deleted",
		payload: {
			protocolId,
			slug: row.slug,
			typeId: row.typeId,
			typeName: type!.name,
			date: row.startsAtLocal
				? row.startsAtLocal.toPlainDate().toString()
				: null,
		},
	});
	await change.hooks.run(
		"protocol.delete",
		{ protocolId, typeId: row.typeId },
		{ tx },
	);
	return true;
}
