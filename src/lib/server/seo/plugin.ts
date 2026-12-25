/*
 * What plugins read about search engines and the site (`ctx.seo`): the resolved indexing decision of a page,
 * the same one the page, its downloads and the sitemap use, and the site's public name.
 */
import type { ServerContext } from "@tingbok/plugin-sdk";
import { resolveIndexingWithHook } from "./indexing.ts";
import { indexingOfProtocol, type ProtocolIndexingDeps } from "./protocol.ts";
import type { StoredSeoSettings } from "./settings.ts";

export type PluginSeoDeps = {
	/** What a decision needs, read at each call. */
	decision(): ProtocolIndexingDeps;
	settings(): Promise<StoredSeoSettings>;
};

export function pluginSeo({
	decision,
	settings,
}: PluginSeoDeps): Pick<ServerContext["seo"], "indexing" | "site"> {
	return {
		async indexing(page) {
			const deps = decision();
			if (page.kind === "plugin-page") {
				return resolveIndexingWithHook(deps.hooks, page, {
					instanceNoindex: deps.instanceNoindex,
				});
			}
			// A protocol that is gone has no page, so nothing about it may be listed.
			return (
				(await indexingOfProtocol(deps, page.protocolId)) ?? {
					index: false,
					source: "protocol",
				}
			);
		},
		async site() {
			const { value } = await settings();
			return { name: value.siteName };
		},
	};
}
