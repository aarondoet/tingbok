/**
 * `ctx.cache` for one plugin: the instance's bus cache, with keys and topics the host prefixes with the
 * plugin's id, so a plugin neither reads nor drops the entries of core or of another plugin.
 */
import type { PluginDb, PluginId, ServerContext } from "@tingbok/plugin-sdk";
import { bus, cached } from "#lib/server/bus/index.ts";
import type { Transaction } from "#lib/server/db/client.ts";
import { acting } from "./acting.ts";

export type PluginCacheDeps = {
	cached: typeof cached;
	/** Sends an invalidation in the plugin's transaction (on its own connection, to the same database). */
	publish(tx: PluginDb, topic: string): Promise<void>;
};

const instance: PluginCacheDeps = {
	cached: (key, loader, options) => cached(key, loader, options),
	publish: (tx, topic) =>
		bus().publish(tx as unknown as Transaction, "cache", topic),
};

export function pluginCache(
	id: PluginId,
	deps: PluginCacheDeps = instance,
): ServerContext["cache"] {
	const own = (name: string) => `plugin:${id}:${name}`;
	return {
		cached: (key, loader, { invalidatedBy, ttl }) =>
			// The value is everybody's, so it holds what every visitor may see, whoever asked first.
			deps.cached(own(key), () => acting.run({ kind: "anonymous" }, loader), {
				invalidatedBy: [invalidatedBy].flat().map(own),
				...(ttl === undefined ? {} : { ttl }),
			}),
		invalidate: (tx, topic) => deps.publish(tx, own(topic)),
	};
}
