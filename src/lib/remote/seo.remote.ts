/*
 * The search-engine remote functions (P7-7): a protocol's "Search engines" choice
 * (`core:protocol.indexing`, editorial). A form, so it works without JavaScript.
 */
import { redirect } from "@sveltejs/kit";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { db, transaction } from "#lib/server/db/index.ts";
import { raise } from "#lib/server/errors.ts";
import type { Resource } from "#lib/server/permissions/types.ts";
import { remoteForm } from "#lib/server/remote-functions.ts";
import { instanceNoindex } from "#lib/server/seo/index.ts";
import { setProtocolIndexing } from "#lib/server/seo/protocol-setting.ts";
import { SetProtocolIndexing } from "./seo.schema.ts";

/** The protocol as a permission resource, read before the permission is checked. */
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
		published: row.status === "published",
	};
}

/** Sets the protocol's search-engine choice, also after publishing, and shows the protocol again. */
export const setIndexing = remoteForm(
	SetProtocolIndexing,
	{
		permission: "core:protocol.indexing",
		resource: protocolResource,
		write: false,
	},
	async (input, { event }) => {
		const slug = await transaction(async (tx) => {
			const result = await setProtocolIndexing(
				tx,
				{ hooks: hookEngine.core, instanceNoindex: instanceNoindex() },
				{
					protocolId: input.protocolId,
					value: input.indexing,
					actor: { kind: "user", id: event.locals.user!.id },
					request: auditRequestOf(event),
				},
			);
			if (result === "missing") raise("protocol-not-found");
			return (await tx.query.protocol.findFirst({
				columns: { slug: true },
				where: { id: input.protocolId },
			}))!.slug;
		});
		redirect(303, `/protocols/${slug}?indexing=1#search-engines`);
	},
);
