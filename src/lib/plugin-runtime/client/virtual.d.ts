// The modules the plugin build generates (src/lib/plugin-runtime/build/virtual.ts).
declare module "virtual:plugins/manifests" {
	import type { PluginManifest } from "@tingbok/plugin-sdk";
	export const manifests: { id: string; manifest: PluginManifest }[];
}

declare module "virtual:plugins/client" {
	import type { ClientEntry } from "@tingbok/plugin-sdk";
	export const clients: Record<string, ClientEntry<unknown>>;
}
