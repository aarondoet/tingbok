/*
 * The handlers of the core rule actions. A handler runs inside the transaction of the rule's run:
 * its writes, audit entry and outbox events commit together with the `rule_run` row, or not at all.
 */
import { eq } from "drizzle-orm";
import type { CoreActionId } from "#lib/rules/catalogue.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { auditAgendaLocked } from "../audit/core.ts";
import type { CoreHooks } from "../hook-points.ts";
import type { Transaction } from "../db/index.ts";
import { protocol } from "../db/schema/index.ts";
import { lockProtocolExclusive } from "../protocol-access/document.ts";
import { emit } from "../outbox/index.ts";

/** What a core action learns about the run it serves. */
export type ActionRun = {
	tx: Transaction;
	protocolId: string;
	typeId: string;
	/** The rule that runs the action (its id within the meeting type). */
	rule: string;
	now: Temporal.Instant;
	hooks: CoreHooks;
};

/**
 * `core/lock-agenda`: sets `agenda_locked_at` and emits `core:agenda.lock`. The `agenda.lock` before-hook runs
 * first and may veto (the run is then recorded as vetoed). An agenda that is already locked is left as it is.
 */
export const coreActionHandlers: Record<
	CoreActionId,
	(run: ActionRun) => Promise<void>
> = {
	"core/lock-agenda": async ({ tx, protocolId, typeId, rule, now, hooks }) => {
		// Exclusive, so no update that is being checked against the unlocked agenda can commit after
		// the lock (the collaboration store checks the agenda under this same lock).
		await lockProtocolExclusive(tx, protocolId);
		const current = await tx.query.protocol.findFirst({
			columns: { agendaLockedAt: true },
			where: { id: protocolId },
		});
		if (!current || current.agendaLockedAt) return;
		await hooks.run("agenda.lock", { protocolId, typeId });
		await tx
			.update(protocol)
			.set({ agendaLockedAt: now })
			.where(eq(protocol.id, protocolId));
		await auditAgendaLocked(tx, {
			actor: { kind: "system" },
			protocolId,
			rule,
		});
		await emit(tx, {
			name: "core:agenda.lock",
			payload: { protocolId, typeId, at: now.toString() },
		});
	},
};
