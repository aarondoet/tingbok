import { redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import { listTemplates } from "#lib/server/pdf/templates.ts";
import type { PageServerLoad } from "./$types";

/** The PDF templates (`core:template.manage`, admins): the list, with the types that use each. */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:template.manage", undefined, locals);
	const { templates } = await listTemplates(db());
	return {
		templates: templates.map(({ id, name, version, usedBy }) => ({
			id,
			name,
			version,
			usedBy,
		})),
		deleted: url.searchParams.get("deleted") === "1",
	};
};
