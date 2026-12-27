import {
	createProviders,
	defineServer,
	exportsFor,
	type PluginId,
	type SeoAppPageRef,
	type SeoHead,
	type SeoLink,
	type SeoPageRef,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import {
	type FeedEntry,
	loadEntries,
	type PublicType,
	publicTypes,
} from "./entries.ts";
import { feedResponse } from "./http.ts";
import { m } from "./i18n.gen.js";
import manifest, { type globalSettings } from "./manifest.ts";
import type {
	EntryContent,
	EntrySource,
	FeedsExports,
	PluginFeed,
	PluginFeedEntry,
} from "./types.ts";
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

/** The longest link title and the most links a page's head may have. */
const LINK_TITLE_MAX = 200;
const LINKS_MAX = 20;

/** What an entry must be after other plugins had their say. Everything else in it is left out. */
const contentSchema = v.object({
	title: v.pipe(v.string(), v.trim(), v.nonEmpty()),
	url: v.pipe(v.string(), v.url(), v.regex(/^https?:/i)),
	summary: v.optional(v.string()),
	items: v.optional(v.array(v.string())),
	html: v.optional(v.string()),
});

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

/** The folder of a feed of another plugin. */
const pluginFolder = (pluginId: PluginId, id: string): string =>
	`/from/${pluginId.replace(":", "/")}/${id}`;

/** The entry of a protocol with its text in the language of the feed. */
function contentOf(entry: FeedEntry, locale: string): EntryContent {
	const date =
		entry.date instanceof Temporal.PlainDate
			? m.entry_date({ date: entry.date }, { locale })
			: m.entry_datetime({ date: entry.date }, { locale });
	return {
		url: entry.url,
		title:
			entry.title ?? m.entry_title({ type: entry.typeName, date }, { locale }),
		summary: date,
		items: entry.agenda,
	};
}

/** The feeds of this instance, over the plugin's context. */
function feedsOf(ctx: ServerContext<{ global: typeof globalSettings }>) {
	const root = `${ctx.config.baseUrl}/api/v1/plugins/tingbok/feeds`;
	const cached = { invalidatedBy: TOPIC };
	const types = () => ctx.cache.cached("types", () => publicTypes(ctx), cached);
	const registered = createProviders<PluginFeed>(ctx.plugins);
	const point = ctx.hooks.defineHook(
		"entry",
		v.object({ source: v.looseObject({}), locale: v.string() }),
	);

	/** An entry after other plugins had their say; nothing when one of them left it out. */
	const shown = async (
		source: EntrySource,
		locale: string,
		{ id, publishedAt, ...content }: PluginFeedEntry,
	): Promise<FeedItem | undefined> => {
		try {
			const result: unknown = await ctx.hooks.run(
				point as never,
				{ source, locale } as never,
				{ inner: async () => content } as never,
			);
			if (result === undefined) return undefined;
			return { id, publishedAt, ...v.parse(contentSchema, result) };
		} catch (err) {
			// Perhaps a plugin wanted to hide the entry, so it is not shown as it was.
			ctx.logger.error({ err, source }, "An entry was left out of a feed");
			return undefined;
		}
	};

	/** Writes one of the site's feeds: what is the same for all of them. */
	const write = async (
		{ file, write: writeFormat }: (typeof FORMATS)[number],
		folder: string,
		language: string,
		feed: Pick<Feed, "id" | "title" | "description" | "items">,
	): Promise<string> => {
		const { name: site } = await ctx.seo.site();
		return writeFormat({
			...feed,
			author: site,
			language,
			siteUrl: `${ctx.config.baseUrl}/`,
			selfUrl: `${root}${folder}/${file}`,
		});
	};

	/** The links to a feed's formats, for the head of a page. */
	const linksTo = (folder: string, feed: string, locale: string): SeoLink[] =>
		FORMATS.map(({ name, file, mediaType }) => ({
			rel: "alternate",
			type: mediaType,
			href: `${root}${folder}/${file}`,
			title: m
				.link_title({ feed, format: name }, { locale })
				.slice(0, LINK_TITLE_MAX),
		}));

	return {
		types,
		register: registered.register,
		addressOf(pluginId: PluginId, id: string) {
			const folder = `${root}${pluginFolder(pluginId, id)}`;
			return { atom: `${folder}/atom.xml`, rss: `${folder}/rss.xml` };
		},
		async typeOf(shortName: string): Promise<PublicType | undefined> {
			const wanted = shortName.toLowerCase();
			return (await types()).find(
				(type) => type.shortName.toLowerCase() === wanted,
			);
		},
		/** The document of a feed; both formats are written from the same cached entries. */
		async document(
			format: (typeof FORMATS)[number],
			type?: PublicType,
		): Promise<string> {
			const { language, entries: limit } = await ctx.settings.global.get();
			const items = await ctx.cache.cached(
				`entries:${type?.id ?? "site"}:${limit}:${language}`,
				async () =>
					loadEntries(ctx, {
						types: await types(),
						typeId: type?.id,
						limit,
						show: (entry) =>
							shown(
								{
									kind: "protocol",
									protocolId: entry.id,
									typeId: entry.typeId,
								},
								language,
								{
									...contentOf(entry, language),
									id: `urn:uuid:${entry.id}`,
									publishedAt: entry.publishedAt,
								},
							),
					}),
				cached,
			);
			const { name: site } = await ctx.seo.site();
			return write(format, folderOf(type), language, {
				// A meeting type can be renamed, so its feed is named by its ID.
				id: type === undefined ? `${root}/atom.xml` : `urn:uuid:${type.id}`,
				title: feedTitle(site, type, language),
				description: m.feed_description({}, { locale: language }),
				items,
			});
		},
		/** The document of a feed of another plugin; nothing when there is none, or its plugin is off. */
		async pluginDocument(
			format: (typeof FORMATS)[number],
			key: string,
		): Promise<string | undefined> {
			const found = registered.get(key);
			if (found === undefined) return undefined;
			const { pluginId, provider } = found;
			const { language, entries: limit } = await ctx.settings.global.get();
			const folder = pluginFolder(pluginId, provider.id);
			const items = await ctx.cache.cached(
				`plugin:${key}:${limit}:${language}`,
				async () => {
					const loaded = await provider.load({ limit, locale: language });
					// Of two entries with the same id, the newer one counts: a feed may name each only once.
					const newest = [...loaded].sort((x, y) =>
						Temporal.Instant.compare(y.publishedAt, x.publishedAt),
					);
					const seen = new Set<string>();
					const items: FeedItem[] = [];
					for (const entry of newest) {
						if (items.length === limit) break;
						const id = `${root}${folder}#${encodeURIComponent(entry.id)}`;
						if (seen.has(id)) continue;
						seen.add(id);
						const item = await shown(
							{
								kind: "plugin",
								plugin: pluginId,
								feed: provider.id,
								id: entry.id,
							},
							language,
							{ ...entry, id },
						);
						if (item !== undefined) items.push(item);
					}
					return items;
				},
				cached,
			);
			return write(format, folder, language, {
				id: `${root}${folder}/atom.xml`,
				title: provider.title(language),
				description: provider.description(language),
				items,
			});
		},
		/** The links to the feeds a page belongs to, named in the language of the page. */
		async links(
			page: SeoPageRef | SeoAppPageRef,
			locale: string,
		): Promise<SeoLink[]> {
			const { name: site } = await ctx.seo.site();
			const links = linksTo("", feedTitle(site, undefined, locale), locale);
			if (page.kind === "protocol") {
				const type = (await types()).find(({ id }) => id === page.typeId);
				if (type !== undefined) {
					links.push(
						...linksTo(folderOf(type), feedTitle(site, type, locale), locale),
					);
				}
			}
			for (const { pluginId, provider } of registered.list()) {
				if (provider.isLinkedOn?.(page) === false) continue;
				const folder = pluginFolder(pluginId, provider.id);
				links.push(...linksTo(folder, provider.title(locale), locale));
			}
			return links;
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
				path: `/from/:scope/:plugin/:feed/${file}`,
				auth: "public",
				handler: async (_input, { headers, params }) => {
					const { scope, plugin, feed } = params;
					const document = await feeds.pluginDocument(
						format,
						`${scope}:${plugin}/${feed}`,
					);
					if (document === undefined)
						return new Response(null, { status: 404 });
					return feedResponse(document, { mediaType, headers });
				},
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
			const links = [
				...(head.links ?? []),
				...(await feeds.links(page, locale)),
			];
			// A head with more links would be refused as a whole.
			return { ...head, links: links.slice(0, LINKS_MAX) };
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

		return exportsFor((caller): FeedsExports => ({
			registerFeed: (feed) => feeds.register(caller, feed),
			addressOf: (id) => feeds.addressOf(caller, id),
			refresh: forget,
		}));
	},
});
