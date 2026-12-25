import {
	defineServer,
	type SeoHead,
	type SeoLink,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import {
	type FeedEntry,
	loadEntries,
	type PublicType,
	publicTypes,
} from "./entries.ts";
import { feedResponse } from "./http.ts";
import { m } from "./i18n.gen.js";
import manifest, { type globalSettings } from "./manifest.ts";
import { atomXml, type Feed, type FeedItem, rssXml } from "./xml.ts";

/** Atom first: a reader that takes the first link it finds gets the richer format. */
const FORMATS = [
	{
		name: "Atom",
		file: "atom.xml",
		mediaType: "application/atom+xml",
		write: atomXml,
	},
	{
		name: "RSS",
		file: "rss.xml",
		mediaType: "application/rss+xml",
		write: rssXml,
	},
] as const;

/** The one cache topic: whatever changes a feed drops them all. */
const TOPIC = "feeds";

/** The longest link title a page's head may have. */
const LINK_TITLE_MAX = 200;

/** The folder of the site's feeds, or of one meeting type's, below the plugin's mount point. */
const folderOf = (type?: PublicType): string =>
	type === undefined
		? ""
		: `/types/${encodeURIComponent(type.shortName.toLowerCase())}`;

const feedTitle = (
	site: string,
	type: PublicType | undefined,
	locale: string,
): string =>
	type === undefined
		? m.feed_title({ site }, { locale })
		: m.feed_title_type({ site, type: type.name }, { locale });

/** An entry with its text in the language of the feed. */
function itemOf(entry: FeedEntry, locale: string): FeedItem {
	const date =
		entry.date instanceof Temporal.PlainDate
			? m.entry_date({ date: entry.date }, { locale })
			: m.entry_datetime({ date: entry.date }, { locale });
	return {
		id: entry.id,
		url: entry.url,
		title:
			entry.title ?? m.entry_title({ type: entry.typeName, date }, { locale }),
		date,
		publishedAt: entry.publishedAt,
		agenda: entry.agenda,
	};
}

/** The feeds of this instance, over the plugin's context. */
function feedsOf(ctx: ServerContext<{ global: typeof globalSettings }>) {
	const root = `${ctx.config.baseUrl}/api/v1/plugins/tingbok/feeds`;
	const cached = { invalidatedBy: TOPIC };
	const types = () => ctx.cache.cached("types", () => publicTypes(ctx), cached);

	return {
		types,
		async typeOf(shortName: string): Promise<PublicType | undefined> {
			const wanted = shortName.toLowerCase();
			return (await types()).find(
				(type) => type.shortName.toLowerCase() === wanted,
			);
		},
		/** The document of a feed; both formats are written from the same cached entries. */
		async document(
			{ file, write }: (typeof FORMATS)[number],
			type?: PublicType,
		): Promise<string> {
			const { language, entries: limit } = await ctx.settings.global.get();
			const entries = await ctx.cache.cached(
				`entries:${type?.id ?? "site"}:${limit}`,
				async () =>
					loadEntries(ctx, { types: await types(), typeId: type?.id, limit }),
				cached,
			);
			const { name: site } = await ctx.seo.site();
			const feed: Feed = {
				// A meeting type can be renamed, so its feed is named by its ID.
				id: type === undefined ? `${root}/atom.xml` : `urn:uuid:${type.id}`,
				title: feedTitle(site, type, language),
				description: m.feed_description({}, { locale: language }),
				author: site,
				language,
				siteUrl: `${ctx.config.baseUrl}/`,
				selfUrl: `${root}${folderOf(type)}/${file}`,
				items: entries.map((entry) => itemOf(entry, language)),
			};
			return write(feed);
		},
		/** The links to a feed's formats, named in the language of the page. */
		async links(
			type: PublicType | undefined,
			locale: string,
		): Promise<SeoLink[]> {
			const { name: site } = await ctx.seo.site();
			const feed = feedTitle(site, type, locale);
			return FORMATS.map(({ name, file, mediaType }) => ({
				rel: "alternate",
				type: mediaType,
				href: `${root}${folderOf(type)}/${file}`,
				title: m
					.link_title({ feed, format: name }, { locale })
					.slice(0, LINK_TITLE_MAX),
			}));
		},
	};
}

export default defineServer({
	manifest,
	actions: {},
	setup: (ctx) => {
		const feeds = feedsOf(ctx);

		for (const format of FORMATS) {
			const { file, mediaType } = format;
			ctx.routes.add({
				method: "GET",
				path: `/${file}`,
				auth: "public",
				handler: async (_input, { headers }) =>
					feedResponse(await feeds.document(format), { mediaType, headers }),
			});
			ctx.routes.add({
				method: "GET",
				path: `/types/:type/${file}`,
				auth: "public",
				handler: async (_input, { headers, params }) => {
					const type = await feeds.typeOf(params["type"]!);
					// The same answer for a type that does not exist and one that is not public.
					if (type === undefined) return new Response(null, { status: 404 });
					return feedResponse(await feeds.document(format, type), {
						mediaType,
						headers,
					});
				},
			});
		}

		ctx.hooks.wrap("seo.head", async (next, { page, locale }) => {
			const head = (await next()) as SeoHead;
			const links = await feeds.links(undefined, locale);
			if (page.kind === "protocol") {
				const type = (await feeds.types()).find(({ id }) => id === page.typeId);
				if (type !== undefined)
					links.push(...(await feeds.links(type, locale)));
			}
			return { ...head, links: [...(head.links ?? []), ...links] };
		});

		// Whatever changes what a feed lists. The settings and the site's name are read afresh for each request.
		const forget = () => ctx.cache.invalidate(ctx.db, TOPIC);
		for (const change of [
			"protocol.publish",
			"protocol.unpublish",
			"protocol.delete",
			"type.save",
			"seo.indexing-changed",
		] as const) {
			ctx.hooks.after(change, forget);
		}
	},
});
