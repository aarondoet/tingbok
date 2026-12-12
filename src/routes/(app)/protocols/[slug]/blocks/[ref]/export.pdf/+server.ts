import { pdfResponse } from "#lib/server/pdf/respond.ts";
import type { RequestHandler } from "./$types";

/** The PDF of one block (a decision sheet), always the public version. */
export const GET: RequestHandler = ({ locals, params, url }) =>
	pdfResponse(locals, {
		slug: params.slug,
		version: url.searchParams.get("version"),
		blockRef: params.ref,
	});
