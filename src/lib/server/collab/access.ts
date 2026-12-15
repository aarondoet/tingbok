/**
 * The access of a collaboration connection (SPEC §6.6): the user's groups (refreshed when due), the
 * protocol and the permission policy decide whether the connection may read and whether it may
 * write. The policy is the only code that looks at groups (lint rule).
 */
import type { Temporal } from "#lib/time/temporal.ts";
import type { CurrentGroups } from "../auth/groups.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor, ProtocolRef } from "../permissions/types.ts";
import type { PROTOCOL_STATUSES } from "../db/schema/protocol.ts";

/** The protocol columns the access decision reads. */
export type ProtocolRow = {
	id: string;
	typeId: string;
	status: (typeof PROTOCOL_STATUSES)[number];
};

export type AccessDeps = {
	groups: {
		current(userId: string, within?: Temporal.Duration): Promise<CurrentGroups>;
	};
	loadProtocol(protocolId: string): Promise<ProtocolRow | undefined>;
	loadPolicy(): Promise<Policy>;
};

export type Access =
	| {
			kind: "granted";
			/** Reads the internal version (sync step 1, awareness). */
			read: boolean;
			/** Writes: edits the protocol, and it is not published or publishing. */
			write: boolean;
			/** The protocol is published or publishing, so it is read-only for everyone. */
			published: boolean;
			/**
			 * May change the agenda's outline after the agenda is locked (`core:protocol.agenda.override`);
			 * everyone else's structural change is refused.
			 */
			overrideAgenda: boolean;
			actor: Actor;
			ref: ProtocolRef;
	  }
	| { kind: "ended" }
	| { kind: "missing" };

/** Whether a protocol in this state is read-only for everyone (SPEC §6.6). */
export function isFrozen(status: ProtocolRow["status"]): boolean {
	return status === "publishing" || status === "published";
}

/**
 * The access of `userId` to `protocolId` now. `within` is how old the group snapshot may be before
 * it is refreshed (default: the refresh interval); `ended` when the user's sessions have ended.
 * Reading needs `core:protocol.read-internal`; `core:protocol.edit` implies it and also allows
 * writing.
 */
export async function accessOf(
	deps: AccessDeps,
	userId: string,
	protocolId: string,
	within?: Temporal.Duration,
): Promise<Access> {
	const current = await deps.groups.current(userId, within);
	if (current.kind === "ended") return { kind: "ended" };
	const row = await deps.loadProtocol(protocolId);
	if (!row) return { kind: "missing" };
	const published = isFrozen(row.status);
	const ref: ProtocolRef = {
		kind: "protocol",
		id: row.id,
		typeId: row.typeId,
		published,
	};
	const actor: Actor = { kind: "user", id: userId, groups: current.groups };
	const policy = await deps.loadPolicy();
	const edit = policy.can(actor, "core:protocol.edit", ref);
	const read = edit || policy.can(actor, "core:protocol.read-internal", ref);
	const overrideAgenda = policy.can(
		actor,
		"core:protocol.agenda.override",
		ref,
	);
	return {
		kind: "granted",
		read,
		write: edit && !published,
		published,
		overrideAgenda,
		actor,
		ref,
	};
}
