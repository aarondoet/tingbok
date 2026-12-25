import type { SeoHead } from "@tingbok/plugin-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { DEFAULT_SEO_SETTINGS, type SeoSettings } from "#lib/seo/settings.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import {
	appPageHeadData,
	headData,
	headWithHooks,
	iconLinks,
	protocolHead,
	shareImage,
	siteHead,
	validatedHead,
	type PublicProtocolFacts,
	type SiteContext,
} from "./head.ts";
import { serializeJsonLd } from "./json-ld.ts";

vi.mock("../log.ts", () => ({ logger: { warn: vi.fn() } }));

const site = (settings: Partial<SeoSettings> = {}): SiteContext => ({
	origin: "https://t.example.org",
	locale: "en",
	settings: { ...DEFAULT_SEO_SETTINGS, ...settings },
});

const facts: PublicProtocolFacts = {
	slug: "bm-2026-12-07",
	path: "/p/bm/bm-2026-12-07",
	typeName: "Board",
	dateText: "2026-12-07 19:00",
	agendaTitles: ["Budget", "Plans"],
	start: Temporal.PlainDateTime.from("2026-12-07T19:00:00"),
	dateOnly: false,
	timeZone: "UTC",
	publishedAt: Temporal.Instant.from("2026-12-08T10:00:00Z"),
	modifiedAt: Temporal.Instant.from("2026-12-09T10:00:00Z"),
};

describe("the site head", () => {
	useLocale("en");

	it("describes the site with the bundled image and default icons", () => {
		const head = siteHead(site(), { canonical: "https://t.example.org/login" });
		expect(head.title).toBe("Tingbok");
		expect(head.description).toBe("Meeting minutes and agendas.");
		expect(head.openGraph).toMatchObject({
			"og:site_name": "Tingbok",
			"og:type": "website",
			"og:locale": "en",
			"og:image": "https://t.example.org/og-default.png",
			"og:image:width": "1200",
			"og:image:height": "630",
			"og:image:alt": "Tingbok",
		});
		expect(iconLinks(DEFAULT_SEO_SETTINGS)).toEqual([
			{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
			{ rel: "apple-touch-icon", href: "/favicon.svg" },
		]);
	});

	it("uses the settings' description, image and alt text for the locale", () => {
		const settings = {
			siteName: "Club",
			description: { en: "English text", de: "Deutscher Text" },
			image: {
				fileId: "0198d9c0-0000-7000-8000-000000000001",
				hash: "0123456789abcdef",
				ext: "png" as const,
				width: 1200,
				height: 630,
			},
			imageAlt: { en: "A logo" },
		};
		const head = siteHead(site(settings), {
			title: "Login",
			canonical: "https://t.example.org/login",
		});
		expect(head.description).toBe("English text");
		expect(head.openGraph["og:title"]).toBe("Login · Club");
		expect(head.openGraph["og:image"]).toBe(
			"https://t.example.org/og-image/0123456789abcdef.png",
		);
		expect(head.openGraph["og:image:alt"]).toBe("A logo");
		expect(shareImage(site(settings)).width).toBe(1200);
	});

	it("links the admin's icons: the SVG when present, else the 32 px PNG", () => {
		const icons = {
			"32": "0198d9c0-0000-7000-8000-000000000002",
			"180": "0198d9c0-0000-7000-8000-000000000003",
			"192": "0198d9c0-0000-7000-8000-000000000004",
		};
		const base = {
			hash: "0123456789abcdef",
			fileId: "0198d9c0-0000-7000-8000-000000000001",
			icons,
		};
		expect(
			iconLinks({ siteName: "x", favicon: { ...base, kind: "svg" } }),
		).toEqual([
			{
				rel: "icon",
				href: "/icons/0123456789abcdef.svg",
				type: "image/svg+xml",
			},
			{
				rel: "apple-touch-icon",
				href: "/icons/0123456789abcdef-180.png",
				sizes: "180x180",
			},
		]);
		expect(
			iconLinks({ siteName: "x", favicon: { ...base, kind: "png" } })[0],
		).toEqual({
			rel: "icon",
			href: "/icons/0123456789abcdef-32.png",
			type: "image/png",
			sizes: "32x32",
		});
	});
});

describe("the protocol head", () => {
	useLocale("en");

	it("builds title, description, article times and the graph from public facts", () => {
		const head = protocolHead(site(), facts);
		expect(head.title).toBe("Board, 2026-12-07 19:00");
		expect(head.canonical).toBe("https://t.example.org/p/bm/bm-2026-12-07");
		expect(head.description).toBe(
			"Minutes of Board, 2026-12-07 19:00 · 2 agenda items: Budget, Plans",
		);
		expect(head.openGraph).toMatchObject({
			"og:type": "article",
			"article:published_time": "2026-12-08T10:00:00Z",
			"article:modified_time": "2026-12-09T10:00:00Z",
		});
		expect(head.jsonLd.map((node) => node["@type"])).toEqual([
			"Organization",
			"WebSite",
			"Report",
			"CreativeWorkSeries",
			"Event",
			"BreadcrumbList",
		]);
	});

	it("prefers the front-matter title", () => {
		expect(
			protocolHead(site(), { ...facts, title: "Annual meeting" }).title,
		).toBe("Annual meeting");
	});
});

describe("validatedHead", () => {
	useLocale("en");
	let core: SeoHead;
	beforeEach(() => {
		core = protocolHead(site(), facts);
	});

	const link = {
		rel: "alternate",
		type: "application/atom+xml",
		href: "https://t.example.org/atom.xml",
	};

	it("accepts a valid extension", () => {
		const extended = {
			...core,
			links: [{ ...link, title: "Feed" }],
			jsonLd: [...core.jsonLd, { "@type": "Place", name: "x" }],
			meta: [{ name: "author", content: "Club" }],
		};
		expect(validatedHead(extended, core)).toEqual(extended);
	});

	it.each([
		["a relative canonical", { canonical: "/p/x" }],
		["a non-http canonical", { canonical: "javascript:alert(1)" }],
		["a robots meta", { meta: [{ name: "robots", content: "all" }] }],
		["a googlebot meta", { meta: [{ name: "GoogleBot", content: "all" }] }],
		[
			"a tag with name and property",
			{ meta: [{ name: "a", property: "b", content: "c" }] },
		],
		["a too long description", { description: "x".repeat(301) }],
		["a bad directive", { robots: { follow: true, extra: ["a b"] } }],
		["a bad og key", { openGraph: { title: "x" } }],
		[
			"a duplicate property",
			{
				openGraph: { "og:title": "x" },
				meta: [{ property: "og:title", content: "y" }],
			},
		],
		["a link of another kind", { links: [{ ...link, rel: "stylesheet" }] }],
		["a link that is not absolute", { links: [{ ...link, href: "/a.xml" }] }],
		["a link without a media type", { links: [{ ...link, type: "atom" }] }],
		["a link given twice", { links: [link, link] }],
		["no object", "text"],
	])("falls back to the core head for %s", (_name, patch) => {
		const candidate = typeof patch === "string" ? patch : { ...core, ...patch };
		expect(validatedHead(candidate, core)).toBe(core);
	});
});

describe("headWithHooks", () => {
	useLocale("en");
	let core: SeoHead;
	beforeEach(() => {
		core = protocolHead(site(), facts);
	});
	const page = { kind: "protocol", protocolId: "p", typeId: "t" } as const;

	it("lets a handler extend the core head", async () => {
		const run = vi.fn(async (_point, _payload, options) => {
			const head = await options.inner();
			head.jsonLd.push({ "@type": "Place", name: "extra" });
			return head;
		});
		const head = await headWithHooks({ run } as never, page, "en", core);
		expect(head.jsonLd.at(-1)).toEqual({ "@type": "Place", name: "extra" });
		expect(core.jsonLd.at(-1)).not.toEqual({ "@type": "Place", name: "extra" });
	});

	it("uses the core head when a handler fails or returns nothing valid", async () => {
		const failing = vi.fn(async () => {
			throw new Error("boom");
		});
		await expect(
			headWithHooks({ run: failing } as never, page, "en", core),
		).resolves.toBe(core);
		await expect(
			headWithHooks(
				{ run: async () => ({ canonical: "x" }) } as never,
				page,
				"en",
				core,
			),
		).resolves.toBe(core);
	});
});

describe("appPageHeadData", () => {
	useLocale("en");

	it("asks the plugins for the head of a page of the app, and keeps it untitled and noindex", async () => {
		const link = {
			rel: "alternate",
			type: "application/atom+xml",
			href: "https://t.example.org/atom.xml",
		};
		const run = vi.fn(async (_point, _payload, options) => ({
			...(await options.inner()),
			title: "Taken over",
			links: [link],
		}));
		const data = await appPageHeadData(
			{ run } as never,
			site(),
			"sign-in",
			"/login",
		);
		expect(run).toHaveBeenCalledWith(
			"seo.head",
			{ page: { kind: "app-page", page: "sign-in" }, locale: "en" },
			expect.anything(),
		);
		expect(data).toMatchObject({
			title: undefined,
			robots: "noindex, nofollow",
			canonical: "https://t.example.org/login",
			links: [link],
		});
	});
});

describe("headData", () => {
	useLocale("en");

	it("flattens the head and forces noindex", () => {
		const core = protocolHead(site(), facts);
		const icons = iconLinks(DEFAULT_SEO_SETTINGS);
		const data = headData(
			core,
			{ index: false },
			"Tingbok",
			icons,
			serializeJsonLd,
		);
		expect(data.title).toBe("Board, 2026-12-07 19:00 · Tingbok");
		expect(data.robots).toBe("noindex, nofollow");
		expect(data.tags).toContainEqual({
			property: "og:type",
			content: "article",
		});
		expect(data.jsonLd).toContain('"@graph"');
		expect(data.links).toEqual([]);
		const indexable = headData(
			{
				...core,
				title: "Tingbok",
				jsonLd: [],
				openGraph: { "og:image": ["a", "b"] },
				meta: [{ name: "x", content: "y" }],
			},
			{ index: true },
			"Tingbok",
			icons,
			serializeJsonLd,
		);
		expect(indexable.title).toBe("Tingbok");
		expect(indexable.robots).toBe("index, follow");
		expect(indexable.jsonLd).toBeUndefined();
		expect(indexable.tags).toEqual([
			{ property: "og:image", content: "a" },
			{ property: "og:image", content: "b" },
			{ name: "x", content: "y" },
		]);
	});
});
