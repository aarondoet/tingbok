/*
 * `robots.txt` (§10.9): everything is disallowed except the public pages and what they need.
 * Public pages stay allowed even when they are noindex, because a crawler has to fetch a page to see
 * its noindex directive; hiding is done with noindex, never with `Disallow`.
 */
import type { RobotsTxtData } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { logger } from "../log.ts";
import type { CoreHooks } from "../hook-points.ts";

/**
 * The anonymous download routes, as route ids of `src/routes` (without the `(app)` group). The allow
 * list is derived from them, and a test checks that each one is a route of the application.
 */
export const ANONYMOUS_DOWNLOAD_ROUTES = [
	"/protocols/[slug]/attachments/[name]",
	"/protocols/[slug]/export.pdf",
	"/protocols/[slug]/blocks/[ref]/export.pdf",
] as const;

/** A route id as a robots path pattern: `[param]` segments become `*`. */
export const robotsPattern = (route: string): string =>
	route.replace(/\[[^\]]+\]/g, "*");

/** The static assets and the branding every page needs. */
const ASSET_PATHS = [
	"/og-image/",
	"/icons/",
	"/_app/immutable/",
	"/favicon.ico",
	"/favicon.svg",
	"/og-default.png",
	"/sitemap.xml",
	"/sitemaps/",
];

/** The lines no plugin can remove: public pages, assets, anonymous downloads. */
export const CORE_ALLOW: readonly string[] = [
	"/p/",
	...ASSET_PATHS,
	...ANONYMOUS_DOWNLOAD_ROUTES.map(robotsPattern),
];

/** The core file as data. */
export function coreRobots(origin: string): RobotsTxtData {
	return {
		groups: [{ userAgents: ["*"], allow: [...CORE_ALLOW], disallow: ["/"] }],
		sitemaps: [`${origin}/sitemap.xml`],
	};
}

const Line = v.pipe(v.string(), v.regex(/^[^\r\n]*$/), v.maxLength(500));
const Data = v.object({
	groups: v.array(
		v.object({
			userAgents: v.pipe(v.array(Line), v.minLength(1)),
			allow: v.array(Line),
			disallow: v.array(Line),
		}),
	),
	sitemaps: v.array(Line),
});

/** Whether a plugin's file still allows the core paths for everyone and keeps the core sitemap. */
function keepsCore(data: RobotsTxtData, origin: string): boolean {
	const everyone = data.groups.filter((group) =>
		group.userAgents.includes("*"),
	);
	return (
		data.sitemaps.includes(`${origin}/sitemap.xml`) &&
		everyone.length > 0 &&
		CORE_ALLOW.every((path) =>
			everyone.some((group) => group.allow.includes(path)),
		)
	);
}

/** The data after the `seo.robots-txt` hook, or the core data when a plugin's result is invalid. */
export async function robotsWithHooks(
	hooks: CoreHooks,
	origin: string,
): Promise<RobotsTxtData> {
	const core = coreRobots(origin);
	let result: unknown;
	try {
		result = await hooks.run("seo.robots-txt", structuredClone(core), {
			inner: async (payload) => payload,
		});
	} catch (error) {
		logger.warn(
			{ err: error },
			"A seo.robots-txt hook failed; the core file is used",
		);
		return core;
	}
	const parsed = v.safeParse(Data, result);
	if (!parsed.success || !keepsCore(parsed.output, origin)) {
		logger.warn(
			"A seo.robots-txt hook returned an invalid file or removed a core line; the core file is used",
		);
		return core;
	}
	return parsed.output;
}

/** The text of the file. */
export function robotsText(data: RobotsTxtData): string {
	const groups = data.groups.map((group) =>
		[
			...group.userAgents.map((agent) => `User-agent: ${agent}`),
			...group.allow.map((path) => `Allow: ${path}`),
			...group.disallow.map((path) => `Disallow: ${path}`),
		].join("\n"),
	);
	const sitemaps = data.sitemaps.map((url) => `Sitemap: ${url}`);
	return `${[...groups, sitemaps.join("\n")].filter(Boolean).join("\n\n")}\n`;
}
