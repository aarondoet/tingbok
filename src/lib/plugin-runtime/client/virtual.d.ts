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

declare module "virtual:plugins/client" {
	import type { ClientEntry } from "@tingbok/plugin-sdk";
	export const clients: Record<string, ClientEntry<unknown>>;
}

declare module "virtual:plugins/migrations" {
	/** The Drizzle folder of each bundled plugin that has migrations. */
	export const migrations: { id: string; folder: string }[];
}
