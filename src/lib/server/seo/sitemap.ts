/*
 * `sitemap.xml` (§10.9): a sitemap index generated per request from the database (stateless), with
 * child files of published protocols whose decision is `index` and one set of files per plugin
 * source. Only absolute URLs from `PUBLIC_URL`. Sources are public-safe: slugs, type short names and
 * publish times.
 */
import { createHash } from "node:crypto";
import { and, count, eq } from "drizzle-orm";
import { publicPath } from "#lib/protocols/public-path.ts";
import type { SitemapEntry } from "@tingbok/plugin-sdk";
import type { RegisteredSitemapSource } from "@tingbok/plugin-sdk/runtime/server";
import type { Database } from "../db/client.ts";
import { meetingType, protocol } from "../db/schema/index.ts";
import type { CoreHooks } from "../hook-points.ts";
import { logger } from "../log.ts";
import { resolveIndexingWithHook } from "./indexing.ts";
import { indexingOfRow } from "./protocol.ts";

export const SITEMAP_PAGE_SIZE = 10_000;

export type SitemapDeps = {
	database: Database;
	hooks: CoreHooks;
	instanceNoindex: boolean;
	origin: string;
	sources(): readonly RegisteredSitemapSource[];
	pageSize?: number;
};

type Entry = { loc: string; lastmod?: string };

const XML_ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&apos;",
};

export const xmlEscape = (text: string): string =>
	text.replace(/[&<>"']/g, (char) => XML_ESCAPES[char]!);

const NAMESPACE = "http://www.sitemaps.org/schemas/sitemap/0.9";

function xml(root: string, item: string, entries: readonly Entry[]): string {
	const body = entries
		.map(
			(entry) =>
				`<${item}><loc>${xmlEscape(entry.loc)}</loc>${
					entry.lastmod ? `<lastmod>${xmlEscape(entry.lastmod)}</lastmod>` : ""
				}</${item}>`,
		)
		.join("");
	return `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="${NAMESPACE}">${body}</${root}>\n`;
}

export const urlsetXml = (entries: readonly Entry[]): string =>
	xml("urlset", "url", entries);
export const sitemapIndexXml = (entries: readonly Entry[]): string =>
	xml("sitemapindex", "sitemap", entries);

/** A strong validator of a generated body. */
export const etagOf = (body: string): string =>
	`"${createHash("sha256").update(body).digest("hex").slice(0, 32)}"`;

const pages = (total: number, size: number): number => Math.ceil(total / size);

/** The published protocols of types that allow anonymous reading: the candidates, before the decision. */
async function candidateCount(database: Database): Promise<number> {
	const [row] = await database
		.select({ total: count() })
		.from(protocol)
		.innerJoin(meetingType, eq(protocol.typeId, meetingType.id))
		.where(
			and(
				eq(protocol.status, "published"),
				eq(meetingType.anonymousRead, true),
			),
		);
	return row!.total;
}

/** The sitemap index: the protocol files and the plugins' files. */
export async function sitemapIndex(deps: SitemapDeps): Promise<string> {
	const size = deps.pageSize ?? SITEMAP_PAGE_SIZE;
	const entries: Entry[] = [];
	const protocolFiles = pages(await candidateCount(deps.database), size);
	for (let n = 1; n <= protocolFiles; n++) {
		entries.push({ loc: `${deps.origin}/sitemaps/protocols-${n}.xml` });
	}
	for (const { plugin, source } of deps.sources()) {
		const [ns, name] = plugin.split(":");
		let total = 0;
		try {
			total = await source.count();
		} catch (error) {
			logger.warn(
				{ err: error, plugin },
				"A sitemap source failed to count; it is left out",
			);
		}
		for (let n = 1; n <= pages(total, size); n++) {
			entries.push({
				loc: `${deps.origin}/sitemaps/${ns}/${name}/${source.id}-${n}.xml`,
			});
		}
	}
	return sitemapIndexXml(entries);
}

/** One file of published protocols; `undefined` past the last file. */
export async function protocolSitemap(
	deps: SitemapDeps,
	n: number,
): Promise<string | undefined> {
	const size = deps.pageSize ?? SITEMAP_PAGE_SIZE;
	if (n < 1) return undefined;
	const rows = await deps.database.query.protocol.findMany({
		columns: {
			id: true,
			slug: true,
			typeId: true,
			indexing: true,
			publishedAt: true,
		},
		where: { status: "published", type: { anonymousRead: true } },
		with: { type: { columns: { shortName: true, indexing: true } } },
		orderBy: { id: "asc" },
		limit: size,
		offset: (n - 1) * size,
	});
	if (rows.length === 0 && n > 1) return undefined;
	const entries: Entry[] = [];
	for (const row of rows) {
		const decision = await indexingOfRow(deps, row, row.type.indexing);
		if (!decision.index) continue;
		entries.push({
			loc: `${deps.origin}${publicPath(row.type.shortName, row.slug)}`,
			lastmod: row.publishedAt?.toString(),
		});
	}
	return urlsetXml(entries);
}

/** One file of a plugin source; `undefined` when the plugin has no such source or file. */
export async function pluginSitemap(
	deps: SitemapDeps,
	ns: string,
	name: string,
	file: string,
): Promise<string | undefined> {
	const size = deps.pageSize ?? SITEMAP_PAGE_SIZE;
	const match = /^([a-z0-9][a-z0-9-]*)-([1-9][0-9]*)\.xml$/.exec(file);
	if (match === null) return undefined;
	const plugin = `${ns}:${name}`;
	const found = deps
		.sources()
		.find((entry) => entry.plugin === plugin && entry.source.id === match[1]);
	if (found === undefined) return undefined;
	const n = Number(match[2]);
	const prefix = `/p/x/${ns}/${name}/`;
	let listed: SitemapEntry[];
	try {
		listed = await found.source.list({ offset: (n - 1) * size, limit: size });
	} catch (error) {
		logger.warn(
			{ err: error, plugin },
			"A sitemap source failed to list; its file is empty",
		);
		listed = [];
	}
	const entries: Entry[] = [];
	for (const item of listed) {
		if (!item.path.startsWith(prefix) || item.path.includes("..")) {
			logger.warn(
				{ plugin, path: item.path },
				"A sitemap source gave a path outside its prefix; it is dropped",
			);
			continue;
		}
		const decision = await resolveIndexingWithHook(
			deps.hooks,
			{ kind: "plugin-page", pluginId: plugin, path: item.path },
			{ instanceNoindex: deps.instanceNoindex },
		);
		if (!decision.index) continue;
		entries.push({
			loc: `${deps.origin}${item.path}`,
			lastmod: item.lastmod?.toString(),
		});
	}
	return urlsetXml(entries);
}
