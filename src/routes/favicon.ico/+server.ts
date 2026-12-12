import { redirect } from "@sveltejs/kit";
import { seoSettings } from "#lib/server/seo/index.ts";
import { DEFAULT_FAVICON_PATH } from "#lib/seo/settings.ts";
import type { RequestHandler } from "./$types";

/** `/favicon.ico` redirects to the 32×32 icon, or to the bundled icon while no favicon is set. */
export const GET: RequestHandler = async () => {
	const { favicon } = (await seoSettings()).value;
	redirect(
		302,
		favicon ? `/icons/${favicon.hash}-32.png` : DEFAULT_FAVICON_PATH,
	);
};
