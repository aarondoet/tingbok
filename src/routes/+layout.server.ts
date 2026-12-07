import { activePluginIds } from "#lib/plugin-runtime/instance.ts";
import { languageOptions } from "#lib/server/i18n.ts";
import { appVersion } from "#lib/server/version.ts";
import type { LayoutServerLoad } from "./$types";

export const load: LayoutServerLoad = ({ locals }) => ({
	i18n: locals.i18n,
	timeZone: locals.timeZone,
	languages: languageOptions(locals.i18n.locale),
	version: appVersion,
	user: locals.user ? { name: locals.user.name } : null,
	plugins: activePluginIds(),
});
