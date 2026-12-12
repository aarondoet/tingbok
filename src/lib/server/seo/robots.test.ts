import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
	ANONYMOUS_DOWNLOAD_ROUTES,
	CORE_ALLOW,
	coreRobots,
	robotsPattern,
	robotsText,
	robotsWithHooks,
} from "./robots.ts";
import { etagOf, sitemapIndexXml, urlsetXml, xmlEscape } from "./sitemap.ts";

vi.mock("../log.ts", () => ({ logger: { warn: vi.fn() } }));

const origin = "https://t.example.org";

describe("robots.txt", () => {
	it("derives the download allow-list from routes that exist", () => {
		for (const route of ANONYMOUS_DOWNLOAD_ROUTES) {
			const file = `src/routes/(app)${route}/+server.ts`;
			expect(existsSync(file), file).toBe(true);
		}
		expect(robotsPattern("/protocols/[slug]/export.pdf")).toBe(
			"/protocols/*/export.pdf",
		);
		expect(CORE_ALLOW).toContain("/p/");
		expect(CORE_ALLOW).toContain("/protocols/*/attachments/*");
	});

	it("never disallows /p/ and names the sitemap", () => {
		const text = robotsText(coreRobots(origin));
		expect(text).not.toMatch(/Disallow: \/p/);
		expect(text).toMatch(/Disallow: \/\n/);
		expect(text.trimEnd().endsWith(`Sitemap: ${origin}/sitemap.xml`)).toBe(
			true,
		);
	});

	it("keeps a plugin's valid extension and falls back on a bad result", async () => {
		const extended = coreRobots(origin);
		extended.groups.push({ userAgents: ["Bot"], allow: [], disallow: ["/x"] });
		const run = (value: unknown) => ({ run: async () => value }) as never;
		await expect(robotsWithHooks(run(extended), origin)).resolves.toEqual(
			extended,
		);
		const core = coreRobots(origin);
		for (const bad of [
			"text",
			{ ...core, sitemaps: [] },
			{ ...core, groups: [{ userAgents: ["*"], allow: [], disallow: ["/"] }] },
			{
				...core,
				groups: [{ userAgents: ["*"], allow: ["a\nb"], disallow: [] }],
			},
		]) {
			await expect(robotsWithHooks(run(bad), origin)).resolves.toEqual(core);
		}
		const failing = {
			run: async () => {
				throw new Error("x");
			},
		} as never;
		await expect(robotsWithHooks(failing, origin)).resolves.toEqual(core);
	});
});

describe("sitemap XML", () => {
	it("escapes values and builds both kinds of file", () => {
		expect(xmlEscape(`a&b<c>"d'`)).toBe("a&amp;b&lt;c&gt;&quot;d&apos;");
		expect(
			urlsetXml([
				{ loc: "https://a/?x=1&y=2", lastmod: "2026-01-01T00:00:00Z" },
			]),
		).toContain(
			"<url><loc>https://a/?x=1&amp;y=2</loc><lastmod>2026-01-01T00:00:00Z</lastmod></url>",
		);
		expect(sitemapIndexXml([])).toContain("<sitemapindex");
		expect(etagOf("a")).toMatch(/^"[0-9a-f]{32}"$/);
	});
});
