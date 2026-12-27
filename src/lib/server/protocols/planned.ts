/*
 * Planned protocols for plugins (P8-8): the operations behind `ctx.protocols.createPlanned` and
 * `ctx.protocols.deletePlanned`, for whoever the plugin's code acts for. Creation delegates to the shared creation path
 * (`createPlanned` in `create.ts`); deletion locks the row, checks that it is still `planned` and then
 * deletes it through the protocol deletion path, so items and the `protocol.delete` hook behave as usual.
 */
import { eq } from "drizzle-orm";
import { isFrozen } from "../collab/access.ts";
import type { Database, Transaction } from "../db/client.ts";
import { protocol } from "../db/schema/index.ts";
import { raise } from "../errors.ts";
import { auditActorOf } from "../export/core-datasets.ts";
import type { CoreHooks } from "../hook-points.ts";
import { reconcileDeleted } from "../indexer/compile.ts";
import type { IndexerDeps } from "../indexer/index.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor, PermissionId, Resource } from "../permissions/types.ts";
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
	loadPolicy(): Promise<Policy>;
};

/** Refuses an actor without the permission; the system needs none. */
async function demand(
	deps: PlannedDeps,
	actor: Actor,
	permission: PermissionId,
	resource: Resource,
): Promise<void> {
	if (actor.kind === "system") return;
	if ((await deps.loadPolicy()).can(actor, permission, resource)) return;
	raise(actor.kind === "anonymous" ? "unauthenticated" : "forbidden");
}

/** Creates a planned protocol for a plugin, or returns the one its origin key already created. */
export async function createPlannedFor(
	deps: PlannedDeps,
	input: CreatePlannedInput,
	actor: Actor,
): Promise<CreatedPlanned> {
	await demand(deps, actor, "core:protocol.create", {
		kind: "type",
		id: input.typeId,
	});
	return deps.database.transaction((tx) =>
		createPlanned(tx, input, {
			hooks: deps.hooks,
			actor: auditActorOf(actor),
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
	actor: Actor,
): Promise<{ deleted: boolean }> {
	return deps.database.transaction(async (tx) => {
		const [row] = await tx
			.select({ status: protocol.status, typeId: protocol.typeId })
			.from(protocol)
			.where(eq(protocol.id, protocolId))
			.for("update");
		if (row) {
			await demand(deps, actor, "core:protocol.delete", {
				kind: "protocol",
				id: protocolId,
				typeId: row.typeId,
				published: isFrozen(row.status),
			});
		}
		if (row?.status !== "planned") return { deleted: false };
		const deleted = await deleteProtocol(tx, protocolId, {
			hooks: deps.hooks,
			reconcile: deps.reconcile,
			actor: auditActorOf(actor),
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
	loadPolicy(): Promise<Policy>;
	/** Who the plugin's code acts for now. */
	actor(): Actor;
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
			loadPolicy: current.loadPolicy,
			reconcile: async (tx, protocolId) =>
				reconcileDeleted(await current.indexer(), tx, protocolId),
		};
	};
	return {
		create: (input) => createPlannedFor(withReconcile(), input, deps().actor()),
		remove: (protocolId) =>
			deletePlannedFor(withReconcile(), protocolId, deps().actor()),
	};
}
