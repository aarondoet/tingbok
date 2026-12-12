import { error } from "@sveltejs/kit";
import { publicAsset } from "#lib/server/seo/index.ts";
import type { RequestHandler } from "./$types";

/** The icons, `/icons/<hash>.svg` and `/icons/<hash>-<size>.png` (immutable). */
export const GET: RequestHandler = async ({ params }) =>
	(await publicAsset("icons", params.file)) ?? error(404);
