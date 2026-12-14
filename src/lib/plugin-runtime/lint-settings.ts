/*
 * The plugin settings the lint rules read (`RuleContext.settings`): for each running plugin that declares
 * settings, its global and meeting-type values, as a browser may see them (`view`, which leaves secret
 * values out). Server side: the values come from the instance's settings store, read once per request.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import { type BundledManifest, bundled } from "./bundled.ts";
import { activePluginIds } from "./instance.ts";
import { settingsStore } from "./settings-instance.ts";
import type { PluginSettings, SettingsSchemaSet } from "./settings.ts";

/** The settings of one plugin, bound to its declared schemas. */
export type SettingsFor = (
	id: PluginId,
	schemas: SettingsSchemaSet,
) => PluginSettings;

/**
 * The snapshot of one meeting type's lint settings, by plugin id. A plugin appears only when it is
 * running and declares a global or meeting-type scope; each entry holds the scopes it declares.
 */
export async function lintSettingsOf(
	typeId: string,
	ids: readonly PluginId[] = activePluginIds(),
	entries: readonly BundledManifest[] = bundled,
	settings: SettingsFor = (id, schemas) =>
		settingsStore().forPlugin(id, schemas),
): Promise<Record<string, { global?: unknown; meetingType?: unknown }>> {
	const result: Record<string, { global?: unknown; meetingType?: unknown }> =
		{};
	for (const id of ids) {
		const declared = entries.find((entry) => entry.id === id)?.manifest
			.settings;
		if (!declared) continue;
		const store = settings(id, declared);
		const value: { global?: unknown; meetingType?: unknown } = {};
		if (declared.global) value.global = (await store.global.view()).values;
		if (declared.meetingType) {
			value.meetingType = (await store.type(typeId).view()).values;
		}
		if (value.global !== undefined || value.meetingType !== undefined) {
			result[id] = value;
		}
	}
	return result;
}
