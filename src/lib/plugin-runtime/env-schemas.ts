/*
 * The environment the loaded plugins declare (their manifests' `env` and `secrets`), for the configuration's checks.
 * It reads the bundled manifests, so the command-line entries include the plugin build (`server/vite-*`).
 */
import { manifests } from "virtual:plugins/manifests";
import type { PluginEnvSchemas } from "../server/config.ts";

/** Each loaded plugin's declared variables and secrets, with their schemas. */
export function pluginEnvSchemas(): readonly PluginEnvSchemas[] {
	return manifests.map(({ id, manifest }) => ({
		plugin: id,
		env: manifest.env ?? {},
		secrets: manifest.secrets ?? {},
	}));
}
