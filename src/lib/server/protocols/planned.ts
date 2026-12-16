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
import { reconcileDeleted } from "../indexer/compile.ts";
import type { IndexerDeps } from "../indexer/index.ts";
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

/** The operations a plugin's `ctx.protocols` offers for planned protocols. */
export type PlannedProtocols = {
	create(input: CreatePlannedInput): Promise<CreatedPlanned>;
	remove(protocolId: string): Promise<{ deleted: boolean }>;
};

/** The dependencies of `plannedProtocolsOf`, with the indexer's deps read when a deletion reconciles items. */
export type PlannedProtocolDeps = {
	database: Database;
	hooks: CoreHooks;
	indexer: () => Promise<IndexerDeps>;
};

/**
 * The planned-protocol operations of a plugin on this instance. The dependencies are read at each call, so the
 * instance's current database is used. A deletion reconciles the protocol's items against an empty text, as a
 * protocol deletion does.
 */
export function plannedProtocolsOf(
	deps: () => PlannedProtocolDeps,
): PlannedProtocols {
	const withReconcile = (): PlannedDeps => {
		const current = deps();
		return {
			database: current.database,
			hooks: current.hooks,
			reconcile: async (tx, protocolId) =>
				reconcileDeleted(await current.indexer(), tx, protocolId),
		};
	};
	return {
		create: (input) => createPlannedFor(withReconcile(), input),
		remove: (protocolId) => deletePlannedFor(withReconcile(), protocolId),
	};
}
