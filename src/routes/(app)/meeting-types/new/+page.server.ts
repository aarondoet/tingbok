import { redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import type { PageServerLoad } from "./$types";

/** The form of a new meeting type (`core:meeting-type.admin`). */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:meeting-type.admin", undefined, locals);
	return {};
};
