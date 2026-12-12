/*
 * The head and the indexing of a public protocol page (§10.9), from public-safe facts only.
 */
import type { PublicProtocolMeta } from "../protocols/public.ts";
import type { CoreHooks } from "../hook-points.ts";
import { publicPath } from "#lib/protocols/public-path.ts";
import type { SeoSettings } from "#lib/seo/settings.ts";
import {
	absoluteUrl,
	siteHead,
	headData,
	headWithHooks,
	iconLinks,
	protocolHead,
	type HeadData,
	type SiteContext,
} from "./head.ts";
import { indexingOfRow } from "./protocol.ts";
import { resolveIndexingWithHook } from "./indexing.ts";
import type { Indexing } from "./indexing.ts";
import { serializeJsonLd } from "./json-ld.ts";

export type PublicPageDeps = {
	hooks: CoreHooks;
	instanceNoindex: boolean;
	origin: string;
	locale: string;
	settings: SeoSettings;
	/** The zone of the protocol (`getTimezone`). */
	timeZone: string;
};

export type PublicPageSeo = {
	indexing: Indexing;
	head: HeadData;
};

/** The decision and the head of a public protocol page. */
export async function publicProtocolSeo(
	deps: PublicPageDeps,
	page: {
		slug: string;
		type: string;
		typeName: string;
		date: string;
		frontTitle?: string;
		meta: PublicProtocolMeta;
	},
): Promise<PublicPageSeo> {
	const { meta } = page;
	const indexing = await indexingOfRow(
		deps,
		{ id: meta.id, typeId: meta.typeId, indexing: meta.protocolIndexing },
		meta.typeIndexing,
	);
	const site: SiteContext = {
		origin: deps.origin,
		locale: deps.locale,
		settings: deps.settings,
	};
	// A published protocol always has a schedule once the indexer ran; a missing one falls back to the publish time.
	const start =
		meta.startsAtLocal ??
		meta.publishedAt.toZonedDateTimeISO(deps.timeZone).toPlainDateTime();
	const core = protocolHead(site, {
		slug: page.slug,
		path: publicPath(page.type, page.slug),
		title: page.frontTitle,
		typeName: page.typeName,
		dateText: page.date,
		agendaTitles: meta.agendaTitles,
		start,
		end: meta.endsAtLocal ?? undefined,
		dateOnly: meta.dateOnly,
		timeZone: deps.timeZone,
		location: meta.location,
		publishedAt: meta.publishedAt,
		modifiedAt: meta.publishedAt,
	});
	const head = await headWithHooks(
		deps.hooks,
		{ kind: "protocol", protocolId: meta.id, typeId: meta.typeId },
		deps.locale,
		core,
	);
	return {
		indexing,
		head: headData(
			head,
			indexing,
			deps.settings.siteName,
			iconLinks(deps.settings),
			serializeJsonLd,
		),
	};
}

/**
 * The decision and the head of a plugin's public page (`/p/x/<ns>/<name>/…`): the site-level head
 * with the title the page declares, which plugins extend or replace through `seo.head`. Such a page
 * has no type or protocol, so its decision starts from the instance value.
 */
export async function publicPluginPageSeo(
	deps: Pick<
		PublicPageDeps,
		"hooks" | "instanceNoindex" | "origin" | "locale" | "settings"
	>,
	page: { pluginId: string; path: string; title?: string },
): Promise<PublicPageSeo> {
	const ref = {
		kind: "plugin-page" as const,
		pluginId: page.pluginId,
		path: page.path,
	};
	const indexing = await resolveIndexingWithHook(deps.hooks, ref, {
		instanceNoindex: deps.instanceNoindex,
	});
	const site: SiteContext = {
		origin: deps.origin,
		locale: deps.locale,
		settings: deps.settings,
	};
	const core = siteHead(site, {
		title: page.title,
		canonical: absoluteUrl(deps.origin, page.path),
	});
	const head = await headWithHooks(deps.hooks, ref, deps.locale, core);
	return {
		indexing,
		head: headData(
			head,
			indexing,
			deps.settings.siteName,
			iconLinks(deps.settings),
			serializeJsonLd,
		),
	};
}
