/*
 * Deleting a protocol (P6-8): the row, its audit entry and the `protocol.delete` hook, in the
 * caller's transaction. The agenda items, attachments, exports and rule runs go with the row (they
 * cascade); the stored files are left to the cleanup jobs. There is no page for it yet: the service
 * is the operation the hook belongs to, ready for the delete action.
 */
import { eq } from "drizzle-orm";
import type { AuditActor, AuditRequest } from "../audit/log.ts";
import { auditProtocolDeleted } from "../audit/core.ts";
import { emit } from "../outbox/index.ts";

import type { Transaction } from "../db/client.ts";
import { protocol } from "../db/schema/index.ts";
import { type CoreHooks, runBefore } from "../hook-points.ts";

export type DeleteChange = {
	hooks: CoreHooks;
	/** Reconciles the protocol's tracked items against an empty text (`reconcileDeleted`). */
	reconcile: (tx: Transaction, protocolId: string) => Promise<void>;
	actor: AuditActor;
	request?: AuditRequest;
};

/**
 * Deletes a protocol; false when there is none with this id. A `protocol.delete` handler may veto
 * (before anything changes); the `after` event is recorded with the deletion.
 */
export async function deleteProtocol(
	tx: Transaction,
	protocolId: string,
	change: DeleteChange,
): Promise<boolean> {
	const row = await tx.query.protocol.findFirst({ where: { id: protocolId } });
	if (!row) return false;
	await runBefore(change.hooks, "protocol.delete", {
		protocolId,
		typeId: row.typeId,
	});
	// The items it originated go with it, with everything scheduled for them.
	await change.reconcile(tx, protocolId);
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
