import { error } from "@sveltejs/kit";
import { EMBEDDABLE_IMAGE_TYPES } from "#lib/syntax/images.ts";
import { dispositionName } from "#lib/server/attachments/headers.ts";
import { findAttachment, mayDownload } from "#lib/server/attachments/index.ts";
import { db } from "#lib/server/db/index.ts";
import { actorOf, requestPolicy } from "#lib/server/permissions/request.ts";
import { downloadRobotsOf } from "#lib/server/seo/index.ts";
import { storage, StorageNotFoundError } from "#lib/server/storage/index.ts";
import { Readable } from "node:stream";
import type { RequestHandler } from "./$types";

/**
 * Downloads an attachment by name. A public attachment is served to anyone who may read the public
 * protocol (anonymous visitors: only when the protocol is published and its type has anonymous
 * read); an internal one needs `core:protocol.read-internal`. A reader without access gets the same
 * 404 as for a missing attachment. Raster images are shown inline, every other type is a download;
 * the response is never sniffed and never runs scripts.
 */
export const GET: RequestHandler = async ({ locals, params }) => {
	const protocol = await db().query.protocol.findFirst({
		columns: { id: true, typeId: true, status: true },
		where: { slug: params.slug },
	});
	if (!protocol) error(404);
	const attachment = await findAttachment(db(), protocol.id, params.name);
	if (!attachment) error(404);
	const policy = await requestPolicy(locals);
	const allowed = mayDownload(
		policy,
		actorOf(locals),
		{
			id: protocol.id,
			typeId: protocol.typeId,
			published: protocol.status === "published",
		},
		attachment.access,
	);
	if (!allowed) error(404);
	const { file } = attachment;
	let stored;
	try {
		stored = await storage().get(file.storageKey);
	} catch (caught) {
		if (caught instanceof StorageNotFoundError) error(404);
		throw caught;
	}
	const inline = EMBEDDABLE_IMAGE_TYPES.includes(file.mime);
	return new Response(Readable.toWeb(stored.body) as ReadableStream, {
		headers: {
			"content-type": file.mime,
			"content-length": String(stored.size),
			"content-disposition": `${inline ? "inline" : "attachment"}; ${dispositionName(attachment.name)}`,
			"x-content-type-options": "nosniff",
			"content-security-policy": "sandbox; default-src 'none'",
			"cross-origin-resource-policy": "same-origin",
			etag: `"${file.sha256}"`,
			// Only an anonymous request can be a crawler: it gets the protocol's indexing decision.
			"x-robots-tag": await downloadRobotsOf(params.slug, !locals.user),
			// A shared cache must never hold an attachment that an access check let through.
			"cache-control": "private, no-cache",
		},
	});
};
