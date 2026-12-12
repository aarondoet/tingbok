import { error, redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { pageSegments, runtimeFor } from "#lib/plugin-runtime/client/load.ts";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import {
	instanceNoindex,
	publicPluginPageSeo,
	robotsValue,
	seoSettings,
} from "#lib/server/seo/index.ts";
import { config } from "#lib/server/startup.ts";
import type { PageServerLoad } from "./$types";

/**
 * A plugin's public page (`route(…, { public: true })`), reached without signing in. A page that is
 * not public needs sign-in: an anonymous visitor goes to the sign-in page, which returns here. A
 * signed-in user goes to the same page in the app, so the sign-in page never sends them back here.
 */
export const load: PageServerLoad = async ({
	params,
	parent,
	locals,
	url,
	setHeaders,
}) => {
	const { plugins } = await parent();
	const segments = pageSegments(params.ns, params.name, params.path);
	const found = runtimeFor(plugins).match(segments);
	if (!found) error(404, "Not found");
	if (!found.public) {
		redirect(
			303,
			locals.user
				? `/x${url.pathname.slice("/p/x".length)}`
				: loginPath(url.pathname),
		);
	}
	const { value: settings } = await seoSettings();
	const seo = await publicPluginPageSeo(
		{
			hooks: hookEngine.core,
			instanceNoindex: instanceNoindex(),
			origin: config().publicUrl,
			locale: locals.i18n.locale,
			settings,
		},
		{
			pluginId: `${params.ns}:${params.name}`,
			path: url.pathname,
			title: found.title?.(),
		},
	);
	// A public page opts into indexing itself; everything else is noindex by default.
	setHeaders({ "x-robots-tag": robotsValue(seo.indexing) });
	return { segments, seo: seo.head };
};
