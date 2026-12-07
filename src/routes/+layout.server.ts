import { currentActivation } from "#lib/plugin-runtime/live.ts";
import { languageOptions } from "#lib/server/i18n.ts";
import { appVersion } from "#lib/server/version.ts";
import type { LayoutServerLoad } from "./$types";

export const load: LayoutServerLoad = ({ locals, url }) => ({
	// Reading the URL makes SvelteKit run this load on every navigation, so the epoch below is fresh.
	path: url.pathname,
	i18n: locals.i18n,
	timeZone: locals.timeZone,
	languages: languageOptions(locals.i18n.locale),
	version: appVersion,
	user: locals.user ? { name: locals.user.name } : null,
	// The enabled plugins and the activation epoch: the browser rebuilds its runtime, and reloads its
	// messages on the next navigation when the epoch changed.
	plugins: currentActivation().order,
	epoch: currentActivation().epoch,
});
