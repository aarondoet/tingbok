// The modules the plugin build generates (src/lib/plugin-runtime/build/virtual.ts).
declare module "virtual:plugins/manifests" {
	import type { PluginManifest } from "@tingbok/plugin-sdk";
	/** Every bundled plugin, in build order; `sourceId` is its message source (core is 0). */
	export const manifests: {
		id: string;
		sourceId: number;
		manifest: PluginManifest;
	}[];
}

declare module "virtual:plugins/summaries" {
	import type { PluginId } from "@tingbok/plugin-sdk";
	import type { PluginSummary } from "#lib/plugin-runtime/client/runtime.ts";
	/** What the browser's runtime reads of every bundled plugin's manifest, in build order. */
	export const summaries: (PluginSummary & { id: PluginId })[];
}

declare module "virtual:plugins/client" {
	import type { ClientEntry } from "@tingbok/plugin-sdk";
	export const clients: Record<string, ClientEntry<unknown>>;
}

declare module "virtual:plugins/server" {
	import type { ServerEntry } from "@tingbok/plugin-sdk";
	/** The server entries of the bundled plugins that have one, by id. */
	export const servers: Record<string, ServerEntry<never, unknown>>;
}

declare module "virtual:plugins/migrations" {
	/** The Drizzle folder of each bundled plugin that has migrations. */
	export const migrations: { id: string; folder: string }[];
}

declare module "virtual:plugins/binaries" {
	/** The programs the bundled plugins need at run time (server only). */
	export const binaries: { id: string; name: string; path: string }[];
}

declare module "virtual:plugins/messages" {
	/**
	 * Each bundled plugin's own messages (server only): the prefix of its keys and its message functions
	 * by their short names.
	 */
	export const messages: Record<
		string,
		{
			prefix: string;
			messages: Record<string, import("#lib/i18n/runtime.ts").Msg>;
		}
	>;
}

declare module "virtual:plugins/docs" {
	/** The Markdown pages of the bundled plugins' guides (server only). */
	export const docs: {
		plugin: string;
		locale: string;
		page: string;
		text: string;
	}[];
}
