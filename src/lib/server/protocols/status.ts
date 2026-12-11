/*
 * Changing a protocol's status (P6-10): the one function that moves a protocol along its lifecycle.
 * It rejects every transition the table does not list, makes the change a compare-and-set on
 * `version`, sets `drafted_at` at the first draft only (a reopened or unpublished protocol keeps it),
 * and records the audit entry and the `protocol.status-change` event (an outbox event, so webhooks
 * and plugins see it after the commit) in the caller's transaction.
 */
import { and, eq } from "drizzle-orm";
import type { AuditActor, AuditRequest } from "../audit/log.ts";
import { auditProtocolStatusChanged } from "../audit/core.ts";
import type { Transaction } from "../db/client.ts";
import { protocol } from "../db/schema/index.ts";
import { raise } from "../errors.ts";
import type { CoreHooks } from "../hook-points.ts";
import {
	actionsFor,
	canTransition,
	type LifecycleAction,
	type ProtocolStatus,
} from "#lib/protocols/lifecycle.ts";
import { Temporal } from "#lib/time/temporal.ts";

export type StatusChange = {
	hooks: CoreHooks;
	actor: AuditActor;
	request?: AuditRequest;
	/** The version the caller saw; the change is refused with `protocol-changed` when it moved on. */
	expectedVersion?: number;
	clock?: () => Temporal.Instant;
};

export type StatusChanged = {
	from: ProtocolStatus;
	to: ProtocolStatus;
	version: number;
	draftedAt: Temporal.Instant | null;
};

/**
 * Moves a protocol to `to`. `protocol-not-found` for a missing one, `invalid-transition` when the
 * lifecycle does not allow it, `protocol-changed` when another change won the compare-and-set.
 */
export async function changeStatus(
	tx: Transaction,
	protocolId: string,
	to: ProtocolStatus,
	change: StatusChange,
): Promise<StatusChanged> {
	const row = await tx.query.protocol.findFirst({ where: { id: protocolId } });
	if (!row) raise("protocol-not-found");
	if (!canTransition(row.status, to)) raise("invalid-transition");
	if (
		change.expectedVersion !== undefined &&
		change.expectedVersion !== row.version
	) {
		raise("protocol-changed");
	}
	const now = (change.clock ?? (() => Temporal.Now.instant()))();
	const draftedAt = row.draftedAt ?? (to === "draft" ? now : null);
	const updated = await tx
		.update(protocol)
		.set({ status: to, draftedAt, version: row.version + 1, updatedAt: now })
		.where(and(eq(protocol.id, protocolId), eq(protocol.version, row.version)))
		.returning({ version: protocol.version });
	if (updated.length === 0) raise("protocol-changed");
	const from = row.status;
	await auditProtocolStatusChanged(
		tx,
		{
			actor: change.actor,
			protocolId,
			before: { status: from },
			after: { status: to },
			request: change.request,
		},
		change.clock,
	);
	await change.hooks.run(
		"protocol.status-change",
		{ protocolId, from, to },
		{ tx },
	);
	return { from, to, version: updated[0]!.version, draftedAt };
}

export type ActionChange = StatusChange & {
	/** Queues the compile in the transaction (`enqueueCompile` of the instance's queue). */
	enqueueCompile: (tx: Transaction, protocolId: string) => Promise<unknown>;
};

/**
 * Performs a header action in the caller's transaction: "Start meeting" (`planned → in-progress`),
 * "Compile draft" (the first compile moves `in-progress → draft`; in `draft` it compiles again) and
 * "Reopen for editing" (`draft → in-progress`; the items stay as they are). A compile is queued as a
 * keyed job, so two requests at once run it once.
 */
export async function performAction(
	tx: Transaction,
	protocolId: string,
	action: LifecycleAction,
	change: ActionChange,
): Promise<void> {
	const row = await tx.query.protocol.findFirst({
		columns: { status: true, version: true },
		where: { id: protocolId },
	});
	if (!row) raise("protocol-not-found");
	if (!actionsFor(row.status).includes(action)) raise("invalid-transition");
	if (action === "start" || action === "reopen") {
		await changeStatus(tx, protocolId, "in-progress", change);
	} else {
		if (row.status === "in-progress") {
			await changeStatus(tx, protocolId, "draft", change);
		} else if (
			change.expectedVersion !== undefined &&
			change.expectedVersion !== row.version
		) {
			raise("protocol-changed");
		}
		await change.enqueueCompile(tx, protocolId);
	}
}
