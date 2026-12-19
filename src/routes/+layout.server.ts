import type { AdminSectionId } from "#lib/admin-sections.ts";
import { permittedAdminSections } from "#lib/admin-sections.ts";
import { availabilityAnswers } from "#lib/plugin-runtime/availability.ts";
import { currentActivation } from "#lib/plugin-runtime/live.ts";
import { actorOf, requestPolicy } from "#lib/server/permissions/request.ts";
import { languageOptions } from "#lib/server/i18n.ts";
import { appVersion } from "#lib/server/version.ts";
import { privateHeadData, seoSettings } from "#lib/server/seo/index.ts";
import { config } from "#lib/server/startup.ts";
import type { LayoutServerLoad } from "./$types";

/** The administration sections the signed-in user may open: none for a visitor. */
async function adminSectionsOf(locals: App.Locals): Promise<AdminSectionId[]> {
	if (!locals.user) return [];
	const policy = await requestPolicy(locals);
	const actor = actorOf(locals);
	return permittedAdminSections((permission) => policy.can(actor, permission));
}

/** The plugins' availability answers for the signed-in user: none for a visitor. */
async function availabilityOf(
	locals: App.Locals,
): Promise<Record<string, boolean>> {
	if (!locals.user) return {};
	return availabilityAnswers(actorOf(locals));
}

export const load: LayoutServerLoad = async ({ locals, url }) => {
	const { value: settings } = await seoSettings();
	return {
		siteName: settings.siteName,
		// Every page is noindex and unfurls as the site, unless its own load gives a head (the public pages).
		seo: privateHeadData(
			{
				origin: config().publicUrl,
				locale: locals.i18n.locale,
				settings,
			},
			url.pathname,
		),
		// Reading the URL makes SvelteKit run this load on every navigation, so the epoch below is fresh.
		path: url.pathname,
		i18n: locals.i18n,
		timeZone: locals.timeZone,
		languages: languageOptions(locals.i18n.locale),
		version: appVersion,
		user: locals.user ? { name: locals.user.name } : null,
		// The administration sections in the sidebar and the user menu (the pages check their permissions too).
		adminSections: await adminSectionsOf(locals),
		// The plugins' availability answers (`ctx.availability`), read by the navigation on every page.
		availability: await availabilityOf(locals),
		// The enabled plugins and the activation epoch: the browser rebuilds its runtime, and reloads its
		// messages on the next navigation when the epoch changed.
		plugins: currentActivation().order,
		epoch: currentActivation().epoch,
	};
};
