/*
 * The default of every response (§10.9): `X-Robots-Tag: noindex, nofollow`. A public route opts in by
 * setting the header itself, so a new route is noindex unless it says otherwise (fail closed). Nothing
 * here reads settings or hooks: private responses can never be made indexable.
 */
import type { Handle } from "@sveltejs/kit/hooks";
import { PRIVATE_ROBOTS } from "./indexing.ts";

export const handleSeo: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	if (!response.headers.has("x-robots-tag")) {
		response.headers.set("x-robots-tag", PRIVATE_ROBOTS);
	}
	return response;
};
