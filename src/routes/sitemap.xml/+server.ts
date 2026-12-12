import {
	sitemapDeps,
	sitemapIndex,
	xmlResponse,
} from "#lib/server/seo/index.ts";
import type { RequestHandler } from "./$types";

/** The sitemap index, generated per request from the database. */
export const GET: RequestHandler = async ({ request }) =>
	xmlResponse(request, await sitemapIndex(sitemapDeps()));
