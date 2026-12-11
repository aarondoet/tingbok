/*
 * The protocol remote functions (P6-4): creating a protocol. The schema validates, the permission is
 * checked on the meeting type, and the server module makes the change in one transaction with its
 * audit entry. The transaction is opened in the handler, so the redirect comes after the commit.
 */
import { redirect } from "@sveltejs/kit";
import { auditRequestOf, type AuditActor } from "#lib/server/audit/log.ts";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { transaction } from "#lib/server/db/index.ts";
import { createProtocol } from "#lib/server/protocols/create.ts";
import { remoteForm } from "#lib/server/remote-functions.ts";
import { CreateProtocol } from "./protocols.schema.ts";

/**
 * Creates a protocol of a meeting type (`core:protocol.create` on the type) and opens its page. The
 * protocol starts `planned`, or `in-progress` when the meeting starts now.
 */
export const create = remoteForm(
	CreateProtocol,
	{
		permission: "core:protocol.create",
		resource: ({ typeId }) => ({ kind: "type", id: typeId }),
		write: false,
	},
	async (input, { event }) => {
		const actor: AuditActor = { kind: "user", id: event.locals.user!.id };
		const created = await transaction((tx) =>
			createProtocol(tx, input, {
				hooks: hookEngine.core,
				actor,
				request: auditRequestOf(event),
			}),
		);
		redirect(303, `/protocols/${created.slug}`);
	},
);
