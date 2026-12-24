/*
 * Purging a protocol for retention (ADR 0074): the ordinary deletion, except that a refusal (the protocol is
 * being published, or a `protocol.delete` handler vetoed, such as a legal hold) skips the protocol instead of
 * ending the run. Both refusals come before anything is written, so the transaction stays usable.
 */
import { isHttpError } from "@sveltejs/kit";
import type { AuditActor } from "../audit/log.ts";
import type { Transaction } from "../db/client.ts";
import type { CoreHooks } from "../hook-points.ts";
import { deleteProtocol } from "./delete.ts";

export type PurgeProtocolDeps = {
	hooks: CoreHooks;
	reconcile: (tx: Transaction, protocolId: string) => Promise<void>;
};

/** Whether the deletion was refused, as opposed to failed. */
function isRefusal(caught: unknown): boolean {
	return (
		isHttpError(caught) &&
		(caught.body.code === "hook-aborted" ||
			caught.body.code === "invalid-transition")
	);
}

/** Deletes a protocol; false when it is gone or its deletion was refused. */
export async function purgeProtocol(
	deps: PurgeProtocolDeps,
	tx: Transaction,
	protocolId: string,
	{ actor, dryRun }: { actor: AuditActor; dryRun: boolean },
): Promise<boolean> {
	try {
		return await deleteProtocol(tx, protocolId, {
			hooks: deps.hooks,
			// The plugins reconcile on their own connections, which rolling back a dry run would not undo.
			reconcile: dryRun ? async () => {} : deps.reconcile,
			actor,
		});
	} catch (caught) {
		if (isRefusal(caught)) return false;
		throw caught;
	}
}
