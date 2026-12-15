import { redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import type { PageServerLoad } from "./$types";

/** The API keys (`core:token.manage`, admins only). Anonymous visitors sign in first. */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:token.manage", undefined, locals);
	return {};
};
