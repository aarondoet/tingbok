/*
 * Planned protocols for plugins (P8-8): the operations behind `ctx.protocols.createPlanned` and
 * `ctx.protocols.deletePlanned`, run as the system actor. Creation delegates to the shared creation path
 * (`createPlanned` in `create.ts`); deletion locks the row, checks that it is still `planned` and then
 * deletes it through the protocol deletion path, so items and the `protocol.delete` hook behave as usual.
 */
import { eq } from "drizzle-orm";
import type { Database, Transaction } from "../db/client.ts";
import { protocol } from "../db/schema/index.ts";
import type { CoreHooks } from "../hook-points.ts";
import { deleteProtocol } from "./delete.ts";
import {
	type CreatePlannedInput,
	type CreatedPlanned,
	createPlanned,
} from "./create.ts";

export type PlannedDeps = {
	database: Database;
	hooks: CoreHooks;
	/** Reconciles a protocol's tracked items against an empty text, in the caller's transaction. */
	reconcile: (tx: Transaction, protocolId: string) => Promise<void>;
};

/** Creates a planned protocol for a plugin, or returns the one its origin key already created. */
export function createPlannedFor(
	deps: PlannedDeps,
	input: CreatePlannedInput,
): Promise<CreatedPlanned> {
	return deps.database.transaction((tx) =>
		createPlanned(tx, input, {
			hooks: deps.hooks,
			actor: { kind: "system" },
		}),
	);
}

/**
 * Deletes a protocol that is still `planned`; any other status (or a missing protocol) answers `false`
 * and changes nothing. The row lock keeps a concurrent transition from starting the protocol meanwhile.
 */
export function deletePlannedFor(
	deps: PlannedDeps,
	protocolId: string,
): Promise<{ deleted: boolean }> {
	return deps.database.transaction(async (tx) => {
		const [row] = await tx
			.select({ status: protocol.status })
			.from(protocol)
			.where(eq(protocol.id, protocolId))
			.for("update");
		if (row?.status !== "planned") return { deleted: false };
		const deleted = await deleteProtocol(tx, protocolId, {
			hooks: deps.hooks,
			reconcile: deps.reconcile,
			actor: { kind: "system" },
		});
		return { deleted };
	});
}
