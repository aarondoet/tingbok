/**
 * Building blocks for permission tests: access lists, snapshots and actors.
 */
import {
	type Actor,
	type Level,
	type PermissionId,
	type ProtocolRef,
	type TypeAccess,
	type TypeAccessSnapshot,
	type TypeRef,
} from "#lib/server/permissions/types.ts";

/** A type's access data from lists of group names. */
export function typeAccess(
	lists: Partial<Record<Level, string[]>> = {},
	anonymousRead = false,
): TypeAccess {
	const list = (level: Level): ReadonlySet<string> =>
		new Set(lists[level] ?? []);
	return {
		anonymousRead,
		lists: {
			public: list("public"),
			internal: list("internal"),
			editorial: list("editorial"),
			manage: list("manage"),
		},
	};
}

export function snapshot(
	types: Record<string, TypeAccess>,
): TypeAccessSnapshot {
	return new Map(Object.entries(types));
}

export function user(...groups: string[]): Actor {
	return { kind: "user", id: "user-1", groups: new Set(groups) };
}

/** A system API key holding `scopes` on every meeting type (it has no groups). */
export function token(scopes: PermissionId[]): Actor {
	return { kind: "token", id: "token-1", scopes: new Set(scopes) };
}

export const system: Actor = { kind: "system" };
export const anonymous: Actor = { kind: "anonymous" };

export function typeRef(id: string): TypeRef {
	return { kind: "type", id };
}

export function protocolRef(typeId: string, published = false): ProtocolRef {
	return { kind: "protocol", id: `protocol-of-${typeId}`, typeId, published };
}
