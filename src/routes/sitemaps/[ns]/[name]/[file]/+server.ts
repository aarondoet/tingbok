import { error } from "@sveltejs/kit";
import {
	pluginSitemap,
	sitemapDeps,
	xmlResponse,
} from "#lib/server/seo/index.ts";
import type { RequestHandler } from "./$types";

/** One file of a plugin's sitemap source (`/sitemaps/<ns>/<name>/<source>-<n>.xml`). */
export const GET: RequestHandler = async ({ request, params }) => {
	const body = await pluginSitemap(
		sitemapDeps(),
		params.ns,
		params.name,
		params.file,
	);
	if (body === undefined) error(404);
	return xmlResponse(request, body);
};
