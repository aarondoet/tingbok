import { pdfResponse } from "#lib/server/pdf/respond.ts";
import type { RequestHandler } from "./$types";

/**
 * The PDF of a protocol: `?version=public` (the default) or `internal` (needs
 * `core:protocol.read-internal`, otherwise 403). A plain link, so it works without JavaScript.
 */
export const GET: RequestHandler = ({ locals, params, url }) =>
	pdfResponse(locals, {
		slug: params.slug,
		version: url.searchParams.get("version"),
	});
