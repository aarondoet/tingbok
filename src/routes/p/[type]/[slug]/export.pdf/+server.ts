import { error } from "@sveltejs/kit";
import { db } from "#lib/server/db/index.ts";
import { requestPolicy } from "#lib/server/permissions/request.ts";
import { pdfResponse } from "#lib/server/pdf/respond.ts";
import { findPublicProtocol } from "#lib/server/protocols/public.ts";
import type { RequestHandler } from "./$types";

/**
 * The anonymous download of a published protocol's stored public PDF. It is the public version for
 * everyone, signed in or not (no `version` is read), and a protocol that is not public is a 404.
 */
export const GET: RequestHandler = async ({ locals, params }) => {
	const found = await findPublicProtocol(
		{ database: db(), policy: await requestPolicy(locals) },
		params.type,
		params.slug,
	);
	if (found === undefined) error(404);
	return pdfResponse(
		locals,
		{ slug: found.slug, version: "public" },
		{ anonymous: true },
	);
};
