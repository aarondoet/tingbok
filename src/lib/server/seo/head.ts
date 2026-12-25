/*
 * The head of a page (§10.9): the core builders for the site level (every page) and for a public
 * protocol, the Valibot check of what a `seo.head` hook returns, and the flattening into what the
 * `SeoHead` component renders. Sources are public-safe by construction: protocol metadata, the type
 * name, public agenda titles, `published_at` and the site settings, never document text.
 */
import type { SeoAppPageRef, SeoHead, SeoPageRef } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import {
	DEFAULT_FAVICON_PATH,
	DEFAULT_SHARE_IMAGE,
	ICON_SIZES,
	localized,
	type SeoSettings,
} from "#lib/seo/settings.ts";
import { m } from "#lib/i18n/generated/messages.js";
import type { CoreHooks } from "../hook-points.ts";
import { logger } from "../log.ts";
import { protocolDescription } from "./description.ts";
import { protocolNodes, serializeJsonLd, siteNodes } from "./json-ld.ts";
import { robotsValue, type Indexing } from "./indexing.ts";
import type { HeadData, HeadTag, IconLink } from "#lib/seo/head-data.ts";
import type { Temporal } from "#lib/time/temporal.ts";

export type { HeadData, HeadTag };

/** What every head needs: the origin, the locale and the site settings. */
export type SiteContext = {
	origin: string;
	locale: string;
	settings: SeoSettings;
};

/** The absolute URL of a path on this instance. */
export const absoluteUrl = (origin: string, path: string): string =>
	`${origin}${path}`;

/** The share image of the site: the setting's, else the bundled default. */
export function shareImage(site: SiteContext) {
	const { image } = site.settings;
	return image
		? {
				url: absoluteUrl(site.origin, `/og-image/${image.hash}.${image.ext}`),
				width: image.width,
				height: image.height,
			}
		: {
				url: absoluteUrl(site.origin, DEFAULT_SHARE_IMAGE.path),
				width: DEFAULT_SHARE_IMAGE.width,
				height: DEFAULT_SHARE_IMAGE.height,
			};
}

/** The icon links of every page (§10.9 item 2). */
export function iconLinks(settings: SeoSettings): IconLink[] {
	const { favicon } = settings;
	if (!favicon) {
		return [
			{ rel: "icon", href: DEFAULT_FAVICON_PATH, type: "image/svg+xml" },
			{ rel: "apple-touch-icon", href: DEFAULT_FAVICON_PATH },
		];
	}
	const [small, apple] = ICON_SIZES;
	const png = (size: number) => `/icons/${favicon.hash}-${size}.png`;
	return [
		favicon.kind === "svg"
			? {
					rel: "icon",
					href: `/icons/${favicon.hash}.svg`,
					type: "image/svg+xml",
				}
			: {
					rel: "icon",
					href: png(small),
					type: "image/png",
					sizes: `${small}x${small}`,
				},
		{
			rel: "apple-touch-icon",
			href: png(apple),
			sizes: `${apple}x${apple}`,
		},
	];
}

/** The site-level head of a page: the title, description and canonical it gives, and the site's Open Graph tags. */
export function siteHead(
	site: SiteContext,
	page: { title?: string; canonical: string; description?: string },
): SeoHead {
	const { settings, locale } = site;
	const description =
		page.description ??
		localized(settings.description, locale) ??
		m.seo_default_description();
	const title = page.title ?? settings.siteName;
	const image = shareImage(site);
	const alt =
		(settings.image && localized(settings.imageAlt, locale)) ||
		settings.siteName;
	return {
		title,
		description,
		canonical: page.canonical,
		robots: { follow: true, extra: [] },
		openGraph: {
			"og:site_name": settings.siteName,
			"og:type": "website",
			"og:title": page.title ? `${page.title} · ${settings.siteName}` : title,
			"og:description": description,
			"og:url": page.canonical,
			"og:locale": locale,
			"og:image": image.url,
			"og:image:width": String(image.width),
			"og:image:height": String(image.height),
			"og:image:alt": alt,
		},
		meta: [],
		jsonLd: siteNodes({
			siteName: settings.siteName,
			origin: site.origin,
			imageUrl: image.url,
		}),
	};
}

/** The public facts of a protocol the head is built from. */
export type PublicProtocolFacts = {
	slug: string;
	/** The canonical path of the public page. */
	path: string;
	title?: string;
	typeName: string;
	/** The page's date text, as the page shows it. */
	dateText: string;
	agendaTitles: readonly string[];
	start: Temporal.PlainDateTime;
	end?: Temporal.PlainDateTime;
	dateOnly: boolean;
	timeZone: string;
	location?: string;
	publishedAt: Temporal.Instant;
	modifiedAt: Temporal.Instant;
};

/** The core head of a public protocol page. */
export function protocolHead(
	site: SiteContext,
	facts: PublicProtocolFacts,
): SeoHead {
	const canonical = absoluteUrl(site.origin, facts.path);
	const title =
		facts.title ??
		m.protocol_view_title({ type: facts.typeName, date: facts.dateText });
	const description = protocolDescription({
		typeName: facts.typeName,
		date: facts.dateText,
		agendaTitles: facts.agendaTitles,
	});
	const base = siteHead(site, { title, canonical, description });
	return {
		...base,
		openGraph: {
			...base.openGraph,
			"og:type": "article",
			"article:published_time": facts.publishedAt.toString(),
			"article:modified_time": facts.modifiedAt.toString(),
		},
		jsonLd: [
			...base.jsonLd,
			...protocolNodes({
				origin: site.origin,
				siteName: site.settings.siteName,
				canonical,
				name: title,
				typeName: facts.typeName,
				start: facts.start,
				end: facts.end,
				dateOnly: facts.dateOnly,
				timeZone: facts.timeZone,
				location: facts.location,
				publishedAt: facts.publishedAt,
				modifiedAt: facts.modifiedAt,
				pdfUrl: `${canonical}/export.pdf`,
			}),
		],
	};
}

// ---- Validation of a plugin's head ----------------------------------------------------------

const HttpUrl = v.pipe(
	v.string(),
	v.check((value) => {
		const url = URL.parse(value);
		return (
			url !== null && (url.protocol === "http:" || url.protocol === "https:")
		);
	}, "must be an absolute http(s) URL"),
);

const FORBIDDEN_NAMES = new Set(["robots", "googlebot"]);

const HeadSchema = v.pipe(
	v.object({
		title: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
		description: v.optional(v.pipe(v.string(), v.maxLength(300))),
		canonical: HttpUrl,
		robots: v.object({
			follow: v.boolean(),
			extra: v.array(
				v.pipe(v.string(), v.regex(/^[a-z0-9:_-]+$/i), v.maxLength(60)),
			),
		}),
		openGraph: v.record(
			v.pipe(
				v.string(),
				v.regex(/^(og|article|profile|book|music|video):[a-z0-9_:.-]+$/),
			),
			v.union([
				v.pipe(v.string(), v.maxLength(2000)),
				v.array(v.pipe(v.string(), v.maxLength(2000))),
			]),
		),
		meta: v.array(
			v.pipe(
				v.object({
					name: v.optional(
						v.pipe(v.string(), v.minLength(1), v.maxLength(100)),
					),
					property: v.optional(
						v.pipe(v.string(), v.minLength(1), v.maxLength(100)),
					),
					content: v.pipe(v.string(), v.maxLength(2000)),
				}),
				v.check(
					(tag) => (tag.name === undefined) !== (tag.property === undefined),
					"needs exactly one of name and property",
				),
				v.check(
					(tag) => !FORBIDDEN_NAMES.has((tag.name ?? "").toLowerCase()),
					"robots directives come only from the robots field and seo.indexing",
				),
			),
		),
		links: v.optional(
			v.pipe(
				v.array(
					v.object({
						rel: v.literal("alternate"),
						type: v.pipe(
							v.string(),
							v.regex(/^[a-z]+\/[a-z0-9.+-]+$/),
							v.maxLength(100),
						),
						href: HttpUrl,
						title: v.optional(v.pipe(v.string(), v.maxLength(200))),
					}),
				),
				v.maxLength(20),
				v.check(
					(links) =>
						new Set(links.map((link) => link.href)).size === links.length,
					"has a duplicate link",
				),
			),
		),
		jsonLd: v.array(v.record(v.string(), v.unknown())),
	}),
	v.check((head) => {
		const keys = [
			...Object.keys(head.openGraph),
			...head.meta.map((tag) => tag.name ?? tag.property!),
		];
		return new Set(keys).size === keys.length;
	}, "has a duplicate property"),
);

/** The head a hook returned when it is valid, else the core head (the problem is logged). */
export function validatedHead(candidate: unknown, core: SeoHead): SeoHead {
	const result = v.safeParse(HeadSchema, candidate);
	if (result.success) return result.output as SeoHead;
	logger.warn(
		{ issues: result.issues.map((issue) => issue.message).slice(0, 5) },
		"A seo.head hook returned an invalid head; the core head is used",
	);
	return core;
}

/** Runs the `seo.head` wrap point around the core head. */
export async function headWithHooks(
	hooks: CoreHooks,
	page: SeoPageRef | SeoAppPageRef,
	locale: string,
	core: SeoHead,
): Promise<SeoHead> {
	let result: unknown;
	try {
		result = await hooks.run(
			"seo.head",
			{ page, locale },
			{ inner: async () => structuredClone(core) },
		);
	} catch (error) {
		logger.warn(
			{ err: error },
			"A seo.head hook failed; the core head is used",
		);
		return core;
	}
	return validatedHead(result, core);
}

// ---- What the component renders -------------------------------------------------------------

/** A page of the app: no title (the page sets it), and always noindex. */
function appHeadData(site: SiteContext, head: SeoHead): HeadData {
	return {
		...headData(
			head,
			{ index: false },
			site.settings.siteName,
			iconLinks(site.settings),
			serializeJsonLd,
		),
		title: undefined,
	};
}

/** The core head of a page that is not public: the site's description, image, icons and canonical address. */
const appHead = (site: SiteContext, path: string): SeoHead =>
	siteHead(site, { canonical: absoluteUrl(site.origin, path) });

/** The head of a page that is not public: no title (the page sets it), noindex, the site's icons and canonical. */
export function privateHeadData(site: SiteContext, path: string): HeadData {
	return appHeadData(site, appHead(site, path));
}

/**
 * The head of a page of the app that visitors reach without signing in (the start and the sign-in page): the
 * private head, which plugins may extend through `seo.head`, for example with links to feeds. It stays noindex.
 */
export async function appPageHeadData(
	hooks: CoreHooks,
	site: SiteContext,
	page: SeoAppPageRef["page"],
	path: string,
): Promise<HeadData> {
	return appHeadData(
		site,
		await headWithHooks(
			hooks,
			{ kind: "app-page", page },
			site.locale,
			appHead(site, path),
		),
	);
}

/** Flattens a head and the indexing decision. A noindex decision forces `noindex, nofollow`. */
export function headData(
	head: SeoHead,
	indexing: Pick<Indexing, "index">,
	siteName: string,
	icons: IconLink[],
	serialize: (nodes: SeoHead["jsonLd"]) => string,
): HeadData {
	const tags: HeadTag[] = [];
	for (const [property, value] of Object.entries(head.openGraph)) {
		for (const content of Array.isArray(value) ? value : [value]) {
			tags.push({ property, content });
		}
	}
	tags.push(...head.meta);
	return {
		title: head.title === siteName ? siteName : `${head.title} · ${siteName}`,
		description: head.description,
		canonical: head.canonical,
		robots: robotsValue(indexing, head.robots),
		tags,
		jsonLd: head.jsonLd.length > 0 ? serialize(head.jsonLd) : undefined,
		icons,
		links: head.links ?? [],
	};
}
