import { render as renderOnServer } from "svelte/server";
import { expect, it } from "vitest";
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

it("renders on the server with the same content, so the head is complete without JavaScript", () => {
	const html = renderOnServer(SeoHead, { props: { seo: full } }).head;
	expect(html).toContain("<title>Annual meeting · Club</title>");
	expect(html).toContain('<meta name="description" content="Budget and board"');
	expect(html).toContain('property="og:title"');
	expect(html).toContain('name="twitter:card"');
	expect(html).toContain('<script type="application/ld+json">');
	expect(html).toContain(
		'<link rel="alternate" type="application/atom+xml" href="https://example.test/atom.xml" title="New protocols"',
	);
	const sparse = renderOnServer(SeoHead, {
		props: {
			seo: {
				...full,
				title: undefined,
				description: undefined,
				jsonLd: undefined,
				tags: [],
			},
		},
	}).head;
	expect(sparse).not.toContain("<title>");
	expect(sparse).not.toContain("description");
	expect(sparse).not.toContain("ld+json");
	expect(
		renderOnServer(SeoHead, { props: { seo: undefined } }).head,
	).not.toContain("canonical");
});
