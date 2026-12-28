import { error, redirect } from "@sveltejs/kit";
import { liveSyntaxRegistry } from "#lib/plugin-runtime/syntax.ts";
import { displayOf } from "#lib/editor/preview/display.ts";
import { previewBlocks } from "#lib/editor/preview/render.ts";
import { outlineOf } from "#lib/protocols/outline.ts";
import { db } from "#lib/server/db/index.ts";
import { requestPolicy } from "#lib/server/permissions/request.ts";
import { protocolAccessDeps } from "#lib/server/protocol-access/index.ts";
import { publicPath } from "#lib/protocols/public-path.ts";
import { loadPublicProtocol } from "#lib/server/protocols/public.ts";
import { protocolBadges } from "#lib/server/protocols/badges.ts";
import { loadBlockViews } from "#lib/server/protocols/block-views.ts";
import { liveBlockViewDeps } from "#lib/plugin-runtime/block-views.ts";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { currentActivation } from "#lib/plugin-runtime/live.ts";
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
	const policy = await requestPolicy(locals);
	const found = await loadPublicProtocol(
		{
			database: db(),
			access: protocolAccessDeps(),
			policy,
			outline: async (text, protocolId) => {
				const registry = liveSyntaxRegistry();
				const display = displayOf(registry, {
					locale: locals.i18n.locale,
					timeZone: await getTimezone({ protocol: { id: protocolId } }),
					inApp: false,
				});
				return outlineOf(previewBlocks(text, registry.parseOptions, display), {
					planned: false,
				});
			},
		},
		params.type,
		params.slug,
	);
	if (found === undefined) error(404);
	if (found.type !== params.type)
		redirect(308, publicPath(found.type, found.slug));
	const { meta, ...rest } = found;
	// What the plugins show of their blocks, as the anonymous actor sees it.
	const views = await loadBlockViews(liveBlockViewDeps(), rest.outline, {
		protocolId: meta.id,
		version: "public",
		actor: { kind: "anonymous" },
	});
	// The badges as the anonymous actor sees them: the page is the same for everyone (ADR 0070).
	const badges = await protocolBadges(
		{
			database: db(),
			policy,
			run: (point, payload) => hookEngine.core.run(point, payload),
		},
		{
			protocolId: meta.id,
			typeId: meta.typeId,
			actor: { kind: "anonymous" },
			page: "public",
		},
	);
	const page = { ...rest, id: meta.id, typeId: meta.typeId, badges };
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
		{ ...rest, meta },
	);
	// The page is the same for every reader, so a cache may keep it for a short while. The frame
	// differs by sign-in state and language, hence the `Vary`. The page opts into indexing itself
	// (everything else is noindex by default), with the protocol's decision.
	setHeaders({
		"cache-control": "public, max-age=60",
		vary: "Cookie, Accept-Language",
		"x-robots-tag": robotsValue(seo.indexing),
		etag: publicPageEtag({
			// The epoch changes with every plugin that is enabled or disabled, which may add to the page.
			body: {
				...page,
				views,
				seo: seo.head,
				plugins: currentActivation().epoch,
			},
			indexing: seo.indexing.index ? "index" : "noindex",
			settingsVersion,
			locale: locals.i18n.locale,
			signedIn: locals.user !== undefined,
		}),
	});
	return { ...page, seo: seo.head };
};
