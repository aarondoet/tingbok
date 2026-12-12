import { error } from "@sveltejs/kit";
import { publicAsset } from "#lib/server/seo/index.ts";
import type { RequestHandler } from "./$types";

/** The share image, `/og-image/<hash>.<ext>` (immutable: the hash changes with the file). */
export const GET: RequestHandler = async ({ params }) =>
	(await publicAsset("og-image", params.file)) ?? error(404);
