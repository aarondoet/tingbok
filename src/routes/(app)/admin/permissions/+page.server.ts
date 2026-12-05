import { redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { permissionsOverview } from "#lib/server/permissions/index.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import type { PageServerLoad } from "./$types";

/**
 * The permissions overview (`core:permission.read`, admins only). Anonymous visitors sign in
 * first and come back here.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:permission.read", undefined, locals);
	return { overview: await permissionsOverview() };
};
