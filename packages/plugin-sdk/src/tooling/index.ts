/*
 * Build-time helpers of the plugin tooling (`tingbok-plugin` and the host's Vite plugin). Node only.
 */
export { satisfiesRange } from "../plugin/version.ts";
export {
	type BinarySource,
	currentPlatform,
	fetchBinaries,
	type FetchBinariesOptions,
	type PluginBinaries,
} from "./binaries.ts";
export {
	ownMessageKeys,
	pluginI18nFiles,
	pluginMessagePrefix,
	writePluginI18n,
} from "./i18n.ts";
export {
	PLUGIN_FOLDERS,
	type PluginPackage,
	readPluginPackage,
} from "./package.ts";
