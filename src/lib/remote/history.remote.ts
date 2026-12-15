/*
 * The history remote functions (P5-11): saving a named version and restoring an earlier one. Both
 * need `core:protocol.edit`; reading the history is a page load with its own check. The
 * transaction is opened in the handler, so the redirect comes after the commit, and the forms also
 * work as plain POSTs.
 */
import { redirect } from "@sveltejs/kit";
import { auditRequestOf, type AuditActor } from "#lib/server/audit/log.ts";
import { appendUpdateIn } from "#lib/server/collab/index.ts";
import type { AgendaGuard } from "#lib/server/collab/store.ts";
import { isFrozen } from "#lib/server/collab/access.ts";
import type { Policy } from "#lib/server/permissions/policy.ts";
import type { Actor, ProtocolRef } from "#lib/server/permissions/types.ts";
import { db, transaction } from "#lib/server/db/index.ts";
import { raise } from "#lib/server/errors.ts";
import {
	nameVersion,
	restoreVersion,
} from "#lib/server/protocol-access/index.ts";
import { remoteForm } from "#lib/server/remote-functions.ts";
import type { Resource } from "#lib/server/permissions/types.ts";
import { NameVersion, RestoreVersion } from "./history.schema.ts";

/** The protocol as a permission resource, and its slug for the redirect. */
async function protocolResource({
	protocolId,
}: {
	protocolId: string;
}): Promise<Resource> {
	const row = await db().query.protocol.findFirst({
		columns: { id: true, typeId: true, status: true },
		where: { id: protocolId },
	});
	if (!row) raise("protocol-not-found");
	return {
		kind: "protocol",
		id: row.id,
		typeId: row.typeId,
		published: row.status === "publishing" || row.status === "published",
	};
}

async function historyPath(
	protocolId: string,
	notice: "named" | "restored" | "unchanged",
): Promise<string> {
	const row = await db().query.protocol.findFirst({
		columns: { slug: true },
		where: { id: protocolId },
	});
	// The permission check found the protocol a moment ago.
	return `/protocols/${row!.slug}/history?notice=${notice}`;
}

/** Saves the current text as a named version (`core:protocol.edit`) and shows the timeline. */
export const name = remoteForm(
	NameVersion,
	{
		permission: "core:protocol.edit",
		resource: protocolResource,
		write: false,
	},
	async (input, { event }) => {
		const userId = event.locals.user!.id;
		const actor: AuditActor = { kind: "user", id: userId };
		await transaction((tx) =>
			nameVersion(tx, {
				protocolId: input.protocolId,
				label: input.label,
				userId,
				actor,
				request: auditRequestOf(event),
			}),
		);
		redirect(303, await historyPath(input.protocolId, "named"));
	},
);

/**
 * The agenda check of a restore: a user with `core:protocol.agenda.override` may change a locked
 * agenda's outline (audited); anyone else may not.
 */
async function agendaGuardOf(
	protocolId: string,
	actor: Actor,
	policy: Policy,
): Promise<AgendaGuard> {
	const row = await db().query.protocol.findFirst({
		columns: { id: true, typeId: true, status: true },
		where: { id: protocolId },
	});
	if (!row) raise("protocol-not-found");
	const ref: ProtocolRef = {
		kind: "protocol",
		id: row.id,
		typeId: row.typeId,
		published: isFrozen(row.status),
	};
	return policy.can(actor, "core:protocol.agenda.override", ref)
		? "audit"
		: "enforce";
}

/**
 * Restores an earlier version (`core:protocol.edit`): a new update makes the text equal to it and a
 * version records the result. History is kept. Shows the timeline afterwards.
 */
export const restore = remoteForm(
	RestoreVersion,
	{
		permission: "core:protocol.edit",
		resource: protocolResource,
		write: false,
	},
	async (input, { event, actor: policyActor, policy }) => {
		const userId = event.locals.user!.id;
		const actor: AuditActor = { kind: "user", id: userId };
		const agendaGuard = await agendaGuardOf(
			input.protocolId,
			policyActor,
			policy,
		);
		const result = await transaction((tx) =>
			restoreVersion(tx, appendUpdateIn, {
				protocolId: input.protocolId,
				versionId: input.versionId,
				userId,
				actor,
				agendaGuard,
				request: auditRequestOf(event),
			}),
		);
		redirect(
			303,
			await historyPath(
				input.protocolId,
				result.changed ? "restored" : "unchanged",
			),
		);
	},
);
