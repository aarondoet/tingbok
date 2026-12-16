import { error, redirect } from "@sveltejs/kit";
import { liveSyntaxRegistry } from "#lib/plugin-runtime/syntax.ts";
import { previewBlocks } from "#lib/editor/preview/render.ts";
import { outlineOf } from "#lib/protocols/outline.ts";
import { db } from "#lib/server/db/index.ts";
import { requestPolicy } from "#lib/server/permissions/request.ts";
import { protocolAccessDeps } from "#lib/server/protocol-access/index.ts";
import { publicPath } from "#lib/protocols/public-path.ts";
import { loadPublicProtocol } from "#lib/server/protocols/public.ts";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { config } from "#lib/server/startup.ts";
import {
	instanceNoindex,
	publicPageEtag,
	publicProtocolSeo,
	robotsValue,
	seoSettings,
} from "#lib/server/seo/index.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import type { PageServerLoad } from "./$types";

/**
 * The public page of a published protocol of a type that allows anonymous reading: the public
 * version for everyone (through `readProtocolText`, as the anonymous actor), signed in or not, rendered on the server. Anything else is a 404. A type
 * written in another case redirects to the canonical lower-case address.
 */
export const load: PageServerLoad = async ({ locals, params, setHeaders }) => {
	const found = await loadPublicProtocol(
		{
			database: db(),
			access: protocolAccessDeps(),
			policy: await requestPolicy(locals),
			outline: (text) =>
				outlineOf(previewBlocks(text, liveSyntaxRegistry().parseOptions), {
					planned: false,
				}),
		},
		params.type,
		params.slug,
	);
	if (found === undefined) error(404);
	if (found.type !== params.type)
		redirect(308, publicPath(found.type, found.slug));
	const { meta, ...page } = found;
	const { value: settings, version: settingsVersion } = await seoSettings();
	const seo = await publicProtocolSeo(
		{
			hooks: hookEngine.core,
			instanceNoindex: instanceNoindex(),
			origin: config().publicUrl,
			locale: locals.i18n.locale,
			settings,
			timeZone: await getTimezone({ protocol: { id: meta.id } }),
		},
		{ ...page, meta },
	);
	// The page is the same for every reader, so a cache may keep it for a short while. The frame
	// differs by sign-in state and language, hence the `Vary`. The page opts into indexing itself
	// (everything else is noindex by default), with the protocol's decision.
	setHeaders({
		"cache-control": "public, max-age=60",
		vary: "Cookie, Accept-Language",
		"x-robots-tag": robotsValue(seo.indexing),
		etag: publicPageEtag({
			body: { ...page, seo: seo.head },
			indexing: seo.indexing.index ? "index" : "noindex",
			settingsVersion,
			locale: locals.i18n.locale,
			signedIn: locals.user !== undefined,
		}),
	});
	return { ...page, seo: seo.head };
};
