import { error } from "@sveltejs/kit";
import {
	protocolSitemap,
	sitemapDeps,
	xmlResponse,
} from "#lib/server/seo/index.ts";
import type { RequestHandler } from "./$types";

/** One file of published protocols (10 000 per file). */
export const GET: RequestHandler = async ({ request, params }) => {
	if (!/^[1-9][0-9]*$/.test(params.n)) error(404);
	const body = await protocolSitemap(sitemapDeps(), Number(params.n));
	if (body === undefined) error(404);
	return xmlResponse(request, body);
};
