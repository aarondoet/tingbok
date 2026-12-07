import { error, json } from "@sveltejs/kit";
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	activePluginIds,
	setActivePlugins,
} from "#lib/plugin-runtime/instance.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only. `?active=a,b` makes these plugins the active ones on this instance, so their client
 * entries and pages are served (plugin enablement is P3-9). Without the parameter it answers the
 * active ids. `?active=` (empty) deactivates every plugin.
 */
function handle(url: URL) {
	const requested = url.searchParams.get("active");
	if (requested !== null) {
		setActivePlugins(requested.split(",").filter(Boolean) as PluginId[]);
	}
	return json({ active: activePluginIds(), marker: MARKER });
}

export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? handle(url) : error(404);
