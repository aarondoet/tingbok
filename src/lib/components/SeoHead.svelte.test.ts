import { expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import type { HeadData } from "#lib/seo/head-data.ts";
import SeoHead from "./SeoHead.svelte";

const full: HeadData = {
	title: "Annual meeting · Club",
	description: "Budget and board",
	canonical: "https://example.test/p/ob/ob-1",
	robots: "index, follow",
	tags: [
		{ property: "og:title", content: "Annual meeting" },
		{ name: "twitter:card", content: "summary" },
	],
	icons: [{ rel: "icon", href: "/brand/icon.svg", type: "image/svg+xml" }],
	links: [
		{
			rel: "alternate",
			type: "application/atom+xml",
			href: "https://example.test/atom.xml",
			title: "New protocols",
		},
	],
	jsonLd: '{"@context":"https://schema.org"}',
};

it("renders the whole head into the document", async () => {
	const screen = await render(SeoHead, { seo: full });
	expect(document.title).toBe("Annual meeting · Club");
	const q = (selector: string) => document.head.querySelector(selector);
	expect(q('meta[name="description"]')?.getAttribute("content")).toBe(
		"Budget and board",
	);
	expect(q('link[rel="canonical"]')?.getAttribute("href")).toBe(full.canonical);
	expect(q('meta[name="robots"]')?.getAttribute("content")).toBe(
		"index, follow",
	);
	expect(q('meta[property="og:title"]')).not.toBeNull();
	expect(q('meta[name="twitter:card"]')).not.toBeNull();
	expect(q('link[href="/brand/icon.svg"]')?.getAttribute("href")).toBe(
		"/brand/icon.svg",
	);
	const feed = q('link[rel="alternate"][type="application/atom+xml"]');
	expect(feed?.getAttribute("href")).toBe("https://example.test/atom.xml");
	expect(feed?.getAttribute("title")).toBe("New protocols");
	expect(q('script[type="application/ld+json"]')?.textContent).toBe(
		full.jsonLd,
	);
	screen.unmount();
});

it("leaves out what the head does not carry, and renders nothing without a head", async () => {
	const sparse = {
		...full,
		title: undefined,
		description: undefined,
		jsonLd: undefined,
		tags: [],
		icons: [],
		links: [],
		canonical: "https://example.test/sparse",
	};
	const screen = await render(SeoHead, { seo: sparse });
	expect(document.head.querySelector('meta[name="description"]')).toBeNull();
	expect(
		document.head.querySelector('script[type="application/ld+json"]'),
	).toBeNull();
	await screen.rerender({ seo: undefined });
	expect(
		document.head.querySelector('link[rel="canonical"][href$="/sparse"]'),
	).toBeNull();
	screen.unmount();
});
