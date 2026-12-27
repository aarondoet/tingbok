/*
 * What other plugins add to a plugin through one of its exports, such as a way of sending mail (`registerTransport`).
 * Providers are code: each plugin registers its own in its setup, on every instance, and only its key is stored.
 */
import type { PluginAccess } from "./exports.ts";
import type { PluginId } from "./id.ts";

/** Something a plugin registered, with its key `<pluginId>/<id>`, which is what settings store. */
export interface Provided<T> {
	readonly key: string;
	readonly pluginId: PluginId;
	readonly provider: T;
}

export interface Providers<T> {
	/** Adds the provider of a plugin (the caller of the export, see `exportsFor`); its id is lower-case words. */
	register(pluginId: PluginId, provider: T): void;
	/** The provider with this key, while its plugin is enabled. */
	get(key: string): Provided<T> | undefined;
	/** Those of the enabled plugins, by key. */
	list(): Provided<T>[];
}

/** The providers of one kind. `plugins` is the context's, which knows the enabled ones. */
export function createProviders<T extends { readonly id: string }>(
	plugins: Pick<PluginAccess, "version">,
): Providers<T> {
	const registered = new Map<string, Provided<T>>();
	const enabled = ({ pluginId }: Provided<T>) =>
		plugins.version(pluginId) !== undefined;
	return {
		register(pluginId, provider) {
			if (!/^[a-z][a-z0-9_-]*$/.test(provider.id)) {
				throw new RangeError(
					`The id of a provider is lower-case words: ${provider.id}`,
				);
			}
			const key = `${pluginId}/${provider.id}`;
			registered.set(key, { key, pluginId, provider });
		},
		get(key) {
			const found = registered.get(key);
			return found && enabled(found) ? found : undefined;
		},
		list: () =>
			[...registered.values()]
				.filter(enabled)
				.sort((a, b) => a.key.localeCompare(b.key)),
	};
}
