import { redirect } from "@sveltejs/kit";
import { adminView } from "#lib/plugin-runtime/admin-text.ts";
import { pluginCatalogue } from "#lib/plugin-runtime/live.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import type { PageServerLoad } from "./$types";

/**
 * The plugin admin (`core:plugin.manage`, admins only): every bundled plugin with its status, the
 * reasons it cannot run, its warnings, suggestions and dependencies. The changes are remote forms
 * on the page, so the page works without JavaScript.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:plugin.manage", undefined, locals);
	const { epoch, plugins } = await pluginCatalogue();
	return {
		epoch,
		plugins: plugins.map(adminView),
	};
};
