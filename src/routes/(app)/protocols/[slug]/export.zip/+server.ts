import { error } from "@sveltejs/kit";
import { protocolZipDeps } from "#lib/server/export/index.ts";
import { protocolZip } from "#lib/server/export/protocol-zip.ts";
import { webBody, zipHeaders } from "#lib/server/export/respond.ts";
import { actorOf, requestPolicy } from "#lib/server/permissions/request.ts";
import type { RequestHandler } from "./$types";

/**
 * The ZIP of a protocol (ADR 0073): `?version=public` (the default) or `internal` (needs
 * `core:protocol.read-internal`, otherwise 403). A plain link, so it works without JavaScript.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const zip = await protocolZip(protocolZipDeps(await requestPolicy(locals)), {
		protocol: { slug: params.slug },
		actor: actorOf(locals),
		version: url.searchParams.get("version"),
	});
	if (zip === undefined) error(404);
	return new Response(webBody(zip.stream), {
		headers: zipHeaders(zip.filename),
	});
};
