/*
 * The meeting types a plugin lists (`ctx.types.readableBy`): the types on which the caller may read the
 * internal parts, as the core policy decides. A user is checked with their current groups, and a
 * session that has ended gets none. The system sees every type. Tokens and anonymous callers get none:
 * a plugin page that lists types is for signed-in users, so the answer fails closed.
 */
import type { TypeReader, TypeSummary } from "@tingbok/plugin-sdk";
import type { CurrentGroups } from "../auth/groups.ts";
import type { Database } from "../db/client.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import type { StoredRecurrence } from "#lib/time/recurrence.ts";

export interface TypeReaderDeps {
	database: () => Database;
	groups: { current(userId: string): Promise<CurrentGroups> };
	policy: () => Promise<Policy>;
}

/** The policy's actor for a plugin's actor, or undefined when the caller may list no types. */
async function policyActorOf(
	actor: Parameters<TypeReader["readableBy"]>[0],
	groups: TypeReaderDeps["groups"],
): Promise<Actor | undefined> {
	if (actor.kind === "system") return { kind: "system" };
	if (actor.kind !== "user" || actor.id === undefined) return undefined;
	const current = await groups.current(actor.id);
	return current.kind === "groups"
		? { kind: "user", id: actor.id, groups: current.groups }
		: undefined;
}

/**
 * A type row as the SDK's summary. The recurrence is present only when the type has one; the stored value
 * is the same `{ rrule, dtstart, exdates? }` shape.
 */
export function typeSummaryOf<
	T extends {
		id: string;
		name: string;
		shortName: string;
		recurrence: StoredRecurrence | null;
	},
>(row: T): Omit<T, "recurrence"> & { recurrence?: StoredRecurrence } {
	const { recurrence, ...rest } = row;
	return recurrence === null ? rest : { ...rest, recurrence };
}

/** The `ctx.types` reader of the host. */
export function typeReaderOf(deps: TypeReaderDeps): TypeReader {
	return {
		async readableBy(actor): Promise<TypeSummary[]> {
			const who = await policyActorOf(actor, deps.groups);
			if (who === undefined) return [];
			const policy = await deps.policy();
			const rows = await deps.database().query.meetingType.findMany({
				columns: { id: true, name: true, shortName: true, recurrence: true },
				orderBy: { name: "asc", id: "asc" },
			});
			return rows
				.filter((row) =>
					policy.can(who, "core:protocol.read-internal", {
						kind: "type",
						id: row.id,
					}),
				)
				.map(typeSummaryOf);
		},
	};
}
