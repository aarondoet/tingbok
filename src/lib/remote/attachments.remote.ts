/*
 * The attachment remote functions (P6-6): removing an attachment (`core:attachment.upload` on the
 * protocol's type) and saving the upload limits (`core:attachment.manage`, admins). Uploading and
 * downloading are routes (`/protocols/<slug>/attachments`), as files do not travel through remote
 * functions.
 */
import { redirect } from "@sveltejs/kit";
import { auditRequestOf, appendAudit } from "#lib/server/audit/log.ts";
import {
	attachmentDeps,
	attachmentSetting,
	deleteAttachment,
} from "#lib/server/attachments/index.ts";
import { db, transaction } from "#lib/server/db/index.ts";
import { writeInstanceSetting } from "#lib/server/db/instance-settings.ts";
import { raise } from "#lib/server/errors.ts";
import { remoteForm } from "#lib/server/remote-functions.ts";
import type { Resource } from "#lib/server/permissions/types.ts";
import {
	DeleteAttachment,
	SaveAttachmentLimits,
} from "./attachments.schema.ts";

/** The protocol as a permission resource, read before the permission is checked. */
async function protocolResource({
	protocolId,
}: {
	protocolId: string;
}): Promise<Resource> {
	const row = await db().query.protocol.findFirst({
		columns: { id: true, typeId: true },
		where: { id: protocolId },
	});
	if (!row) raise("protocol-not-found");
	return { kind: "protocol", id: row.id, typeId: row.typeId, published: false };
}

/**
 * Removes an attachment (`core:attachment.upload`). Its row goes and its file is removed by the
 * cleanup job; text that still names it reports an unknown attachment. A published protocol keeps
 * its attachments. Shows the protocol again afterwards.
 */
export const remove = remoteForm(
	DeleteAttachment,
	{
		permission: "core:attachment.upload",
		resource: protocolResource,
		write: false,
	},
	async (input, { event }) => {
		const protocol = await db().query.protocol.findFirst({
			columns: { slug: true, status: true },
			where: { id: input.protocolId },
		});
		// The permission check found the protocol a moment ago.
		if (protocol!.status === "publishing" || protocol!.status === "published") {
			raise("protocol-read-only");
		}
		const removed = await transaction((tx) =>
			deleteAttachment(tx, attachmentDeps(), {
				...input,
				actor: { kind: "user", id: event.locals.user!.id },
				request: auditRequestOf(event),
			}),
		);
		if (!removed) raise("attachment-not-found");
		redirect(303, `/protocols/${protocol!.slug}`);
	},
);

/** Saves the size limit and the allowed media types (`core:attachment.manage`) and audits the change. */
export const saveLimits = remoteForm(
	SaveAttachmentLimits,
	{ permission: "core:attachment.manage", write: false },
	async (limits, { event }) => {
		await transaction(async (tx) => {
			await writeInstanceSetting(tx, attachmentSetting, limits);
			await appendAudit(tx, {
				action: "core:attachment.limits-changed",
				actor: { kind: "user", id: event.locals.user!.id },
				metadata: limits,
				request: auditRequestOf(event),
			});
		});
		redirect(303, "/admin/attachments?saved=1");
	},
);
