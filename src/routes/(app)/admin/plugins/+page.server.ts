import { redirect } from "@sveltejs/kit";
import { changeOf } from "#lib/plugin-runtime/admin-change.ts";
import { allAdminSettings } from "#lib/plugin-runtime/admin-settings.ts";
import { adminView } from "#lib/plugin-runtime/admin-text.ts";
import { bundled } from "#lib/plugin-runtime/bundled.ts";
import { pluginCatalogue } from "#lib/plugin-runtime/live.ts";
import { updatesView } from "#lib/plugin-runtime/update-check.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { config } from "#lib/server/startup.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import type { PageServerLoad } from "./$types";

/**
 * The plugin admin (`core:plugin.manage`, admins only): every bundled plugin with its status, the
 * reasons it cannot run, its warnings, suggestions and dependencies, the global settings of the plugins
 * that declare them, and the update check of the pinned plugins when it is on. The enable, disable and purge forms work without JavaScript; the settings form needs it.
 * After an enable or disable the URL names the change, which the page reports.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:plugin.manage", undefined, locals);
	const { epoch, plugins } = await pluginCatalogue();
	return {
		epoch,
		plugins: plugins.map(adminView),
		change: changeOf(url.searchParams, plugins),
		settings: await allAdminSettings(bundled),
		// The update check's results: only while PLUGIN_UPDATE_CHECK is on (undefined hides the section).
		updates: config().pluginUpdates.enabled ? await updatesView() : undefined,
	};
};
