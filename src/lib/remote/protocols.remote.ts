/*
 * The protocol remote functions (P6-4): creating a protocol. The schema validates, the permission is
 * checked on the meeting type, and the server module makes the change in one transaction with its
 * audit entry. The transaction is opened in the handler, so the redirect comes after the commit.
 */
import { invalid, isHttpError, redirect } from "@sveltejs/kit";
import { auditRequestOf, type AuditActor } from "#lib/server/audit/log.ts";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { db, transaction } from "#lib/server/db/index.ts";
import {
	enqueueCompile,
	reconcileDeleted,
} from "#lib/server/indexer/compile.ts";
import { instanceIndexerDeps } from "#lib/server/indexer/index.ts";
import { jobs } from "#lib/server/jobs/index.ts";
import { performAction } from "#lib/server/protocols/status.ts";
import type { LifecycleAction } from "#lib/protocols/lifecycle.ts";
import { raise } from "#lib/server/errors.ts";
import {
	publishProtocol,
	unpublishProtocol,
} from "#lib/server/protocols/publish.ts";
import { instancePublishDeps } from "#lib/server/protocols/publish-instance.ts";
import { createProtocol } from "#lib/server/protocols/create.ts";
import { deleteProtocol } from "#lib/server/protocols/delete.ts";
import { remoteForm } from "#lib/server/remote-functions.ts";
import {
	CreateProtocol,
	DeleteProtocol,
	ProtocolAction,
} from "./protocols.schema.ts";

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

/** The protocol as a permission resource, read before the permission is checked. */
async function protocolResource({ protocolId }: { protocolId: string }) {
	const row = await db().query.protocol.findFirst({
		columns: { id: true, typeId: true },
		where: { id: protocolId },
	});
	if (!row) raise("protocol-not-found");
	return {
		kind: "protocol" as const,
		id: row.id,
		typeId: row.typeId,
		published: false,
	};
}

/** A header action as a form (it works without JavaScript): change the status or compile, then show the page again. */
function lifecycleForm(action: LifecycleAction) {
	return remoteForm(
		ProtocolAction,
		{
			permission: "core:protocol.edit",
			resource: protocolResource,
			write: false,
		},
		async (input, { event }) => {
			await transaction((tx) =>
				performAction(tx, input.protocolId, action, {
					hooks: hookEngine.core,
					actor: { kind: "user", id: event.locals.user!.id },
					request: auditRequestOf(event),
					expectedVersion: input.version,
					enqueueCompile: (inner, id) => enqueueCompile(jobs(), inner, id),
				}),
			);
			const row = await db().query.protocol.findFirst({
				columns: { slug: true },
				where: { id: input.protocolId },
			});
			redirect(303, `/protocols/${row!.slug}`);
		},
	);
}

/** "Start meeting": `planned → in-progress`. */
export const start = lifecycleForm("start");
/** "Compile draft": the first compile moves `in-progress → draft`; in `draft` it compiles again. */
export const compile = lifecycleForm("compile");
/** "Reopen for editing": `draft → in-progress`. */
export const reopen = lifecycleForm("reopen");

/**
 * "Publish": the whole flow of SPEC 10.5 (hooks, compile, lint gate, freeze, PDFs, one commit). It
 * runs outside a request transaction because it uses several of its own. A failure leaves a draft and
 * ends the request with the typed error.
 */
export const publish = remoteForm(
	ProtocolAction,
	{
		permission: "core:protocol.publish",
		resource: protocolResource,
		write: false,
	},
	async (input, { event }) => {
		await publishProtocol(
			await instancePublishDeps(event.locals.i18n.locale),
			input.protocolId,
			{
				actor: { kind: "user", id: event.locals.user!.id },
				request: auditRequestOf(event),
				expectedVersion: input.version,
			},
		);
		const row = await db().query.protocol.findFirst({
			columns: { slug: true },
			where: { id: input.protocolId },
		});
		redirect(303, `/protocols/${row!.slug}`);
	},
);

/** "Unpublish": back to a draft, the exports removed. */
export const unpublish = remoteForm(
	ProtocolAction,
	{
		permission: "core:protocol.unpublish",
		resource: protocolResource,
		write: false,
	},
	async (input, { event }) => {
		await transaction((tx) =>
			unpublishProtocol(tx, input.protocolId, {
				hooks: hookEngine.core,
				actor: { kind: "user", id: event.locals.user!.id },
				request: auditRequestOf(event),
				expectedVersion: input.version,
			}),
		);
		const row = await db().query.protocol.findFirst({
			columns: { slug: true },
			where: { id: input.protocolId },
		});
		redirect(303, `/protocols/${row!.slug}`);
	},
);

/**
 * "Delete protocol", from the page's dialog or from the confirmation page. A request that nobody confirmed
 * (the page's button without JavaScript) changes nothing and opens the confirmation page.
 */
export const remove = remoteForm(
	DeleteProtocol,
	{
		permission: "core:protocol.delete",
		resource: protocolResource,
		write: false,
	},
	async (input, { event }) => {
		if (input.confirmed !== "yes") {
			const row = await db().query.protocol.findFirst({
				columns: { slug: true },
				where: { id: input.protocolId },
			});
			redirect(303, `/protocols/${row!.slug}/delete`);
		}
		const deletion = transaction((tx) =>
			deleteProtocol(tx, input.protocolId, {
				hooks: hookEngine.core,
				reconcile: async (inner, id) =>
					reconcileDeleted(await instanceIndexerDeps(), inner, id),
				actor: { kind: "user", id: event.locals.user!.id },
				request: auditRequestOf(event),
				expectedVersion: input.version,
			}),
		);
		await deletion.catch((caught: unknown) => {
			// A plugin's veto, such as a legal hold: its reason belongs on the page, beside the button.
			if (isHttpError(caught) && caught.body.code === "hook-aborted") {
				invalid(caught.body.message);
			}
			throw caught;
		});
		redirect(303, "/protocols?deleted=1");
	},
);
