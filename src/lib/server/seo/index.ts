/** Search-engine and sharing metadata: the instance's dependencies. Import from here. */
import { hookEngine, registrations } from "../../plugin-runtime/instance.ts";
import type { SeoAppPageRef } from "@tingbok/plugin-sdk";
import { appPageHeadData, type HeadData } from "./head.ts";
import { etagOf, type SitemapDeps } from "./sitemap.ts";
import { bus, cached } from "../bus/index.ts";
import { db } from "../db/index.ts";
import {
	readSeoSettings,
	saveSeoSettings,
	type StoredSeoSettings,
} from "./settings.ts";
import { config } from "../startup.ts";
import type { Transaction } from "../db/client.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { storage } from "../storage/index.ts";
import type { AssetDeps } from "./assets.ts";
import { assetFileId, assetResponse } from "./serve.ts";
import { downloadRobots, indexingOfSlug } from "./protocol.ts";

export * from "./description.ts";
export * from "./head.ts";
export * from "./indexing.ts";
export * from "./json-ld.ts";
export * from "./protocol.ts";
export * from "./public-page.ts";
export { publicPageEtag } from "./etag.ts";
export { handleSeo } from "./handle.ts";
export { seoSetting, SEO_SETTINGS_TOPIC } from "./settings.ts";

/** The current settings of this instance (bus-invalidated cache). */
export function seoSettings(): Promise<StoredSeoSettings> {
	return readSeoSettings({ database: db(), cached });
}

/** The head of the start or the sign-in page, with what the plugins add to it. */
export async function appPageSeo(
	page: SeoAppPageRef["page"],
	{ locale, path }: { locale: string; path: string },
): Promise<HeadData> {
	const { value: settings } = await seoSettings();
	return appPageHeadData(
		hookEngine.core,
		{ origin: config().publicUrl, locale, settings },
		page,
		path,
	);
}

/** Saves the settings in `tx` with the instance's bus and hooks. */
export function saveSettings(
	tx: Transaction,
	input: Parameters<typeof saveSeoSettings>[2],
): Promise<boolean> {
	return saveSeoSettings(
		tx,
		{
			hooks: hookEngine.core,
			publish: (transaction, topic) =>
				bus().publish(transaction, "cache", topic),
		},
		input,
	);
}

/** What an unset `indexing` resolves to on this instance, as the forms show it. */
export function instanceIndexing(): "index" | "noindex" {
	return instanceNoindex() ? "noindex" : "index";
}

/** `SEO_NOINDEX`: the instance default, `true` when public pages are hidden unless a type or protocol says otherwise. */
export function instanceNoindex(): boolean {
	return config().seoNoindex ?? false;
}

/**
 * The `X-Robots-Tag` of a download of a protocol's file (stored PDF, attachment, block export). Only
 * an anonymous request can be a crawler, so only it carries the protocol's decision.
 */
export async function downloadRobotsOf(
	slug: string,
	anonymous: boolean,
): Promise<string> {
	return downloadRobots(
		anonymous,
		anonymous
			? await indexingOfSlug(
					{
						database: db(),
						hooks: hookEngine.core,
						instanceNoindex: instanceNoindex(),
					},
					slug,
				)
			: undefined,
	);
}

export * from "./robots.ts";
export * from "./sitemap.ts";

/** The dependencies of the sitemap routes on this instance. */
export function sitemapDeps(): SitemapDeps {
	return {
		database: db(),
		hooks: hookEngine.core,
		instanceNoindex: instanceNoindex(),
		origin: config().publicUrl,
		sources: () => registrations.sitemapSources(),
	};
}

/** A generated XML file: cached for five minutes, with a validator; `undefined` becomes a 404 by the caller. */
export function xmlResponse(request: Request, body: string): Response {
	const etag = etagOf(body);
	const headers = {
		etag,
		"cache-control": "public, max-age=300",
	};
	if (request.headers.get("if-none-match") === etag) {
		return new Response(null, { status: 304, headers });
	}
	return new Response(body, {
		headers: { ...headers, "content-type": "application/xml; charset=utf-8" },
	});
}

export * from "./assets.ts";
export * from "./images.ts";
export { assetFileId } from "./serve.ts";

/** The dependencies of the image changes on this instance. */
export function assetDeps(): AssetDeps {
	const clock = () => Temporal.Now.instant();
	return {
		hooks: hookEngine.core,
		publish: (tx, topic) => bus().publish(tx, "cache", topic),
		database: db(),
		clock,
		files: {
			database: db(),
			storage: storage(),
			pendingGraceSeconds: config().storage.pendingGraceSeconds,
			clock,
		},
	};
}

/** The public response for `/og-image/<file>` or `/icons/<file>`; `undefined` when nothing is served there. */
export async function publicAsset(
	area: "og-image" | "icons",
	file: string,
): Promise<Response | undefined> {
	const { value } = await seoSettings();
	const fileId = assetFileId(value, area, file);
	if (fileId === undefined) return undefined;
	return assetResponse({ database: db(), storage: storage() }, fileId);
}
