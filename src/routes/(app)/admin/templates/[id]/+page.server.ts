import { error, redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import { getTemplate } from "#lib/server/pdf/templates.ts";
import type { PageServerLoad } from "./$types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One template for editing (`core:template.manage`, admins): its current texts, assets and version count. */
export const load: PageServerLoad = async ({ locals, params, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:template.manage", undefined, locals);
	if (!UUID.test(params.id)) error(404, "Not found");
	const template = await getTemplate(db(), params.id);
	if (!template) error(404, "Not found");
	return {
		id: template.id,
		name: template.name,
		version: template.version,
		versions: template.versions.length,
		texts: template.texts,
		assets: template.assets,
		saved: url.searchParams.get("saved") === "1",
		reset: url.searchParams.get("reset") === "1",
	};
};
