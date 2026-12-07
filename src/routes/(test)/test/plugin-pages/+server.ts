import { error, json } from "@sveltejs/kit";
import { disablePlugin, enablePlugin } from "#lib/plugin-runtime/admin.ts";
import { activePluginIds } from "#lib/plugin-runtime/instance.ts";
import { commandDeps } from "#lib/plugin-runtime/live.ts";
import { config } from "#lib/server/startup.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only. `?active=a,b` enables these plugins and disables the others through the admin's own
 * commands, so the change is stored and published like any other and every instance follows it. Their
 * client entries and pages are then served. Without the parameter it answers the active ids. `?active=`
 * (empty) disables every plugin.
 */
async function handle(url: URL) {
	const requested = url.searchParams.get("active");
	if (requested !== null) {
		const wanted = new Set(requested.split(",").filter(Boolean));
		const deps = commandDeps(config());
		const enabled = new Set<string>(
			(await deps.rows())
				.filter((row) => row.enabled)
				.map((row) => row.pluginId),
		);
		const actor = { kind: "system" as const };
		for (const id of enabled) {
			if (!wanted.has(id)) await disablePlugin(deps, { id, actor });
		}
		for (const id of wanted) {
			if (!enabled.has(id)) await enablePlugin(deps, { id, actor });
		}
	}
	return json({ active: activePluginIds(), marker: MARKER });
}

export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
