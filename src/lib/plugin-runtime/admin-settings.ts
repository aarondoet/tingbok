/*
 * The plugin admin's settings: for each bundled plugin that declares global settings,
 * its field tree, the values a browser may see (no secret value), and the text of the field titles and
 * descriptions, which are message keys of the plugin. Server only: the texts are resolved here, so the
 * browser receives strings and never the plugin's message functions.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import type { BundledManifest } from "./bundled.ts";
import { textInSources } from "#lib/i18n/runtime.ts";
import type { messages as pluginMessageModules } from "virtual:plugins/messages";
import { CORE_SOURCE } from "@tingbok/plugin-sdk/runtime";
import { pluginMessageOf } from "./bundled.ts";
import { type PluginSettings, type SettingsSchemaSet } from "./settings.ts";
import { settingsStore } from "./settings-instance.ts";
import {
	type Field,
	settingsFields,
	type Values,
} from "@tingbok/plugin-sdk/runtime";

/** A plugin's global settings, as the admin page shows them. */
export type AdminSettings = {
	fields: Field[];
	/** The stored values, without any secret value. */
	values: Values;
	/** The secret fields that hold a value. */
	secrets: string[];
	/** The text of each title and description key the fields use, in the request's language. */
	texts: Record<string, string>;
};

/** The message keys of a field tree: titles and descriptions, nested fields included. */
function textKeysOf(fields: readonly Field[]): string[] {
	return fields.flatMap((field) => {
		const own = [field.title, field.description].filter(
			(key): key is string => key !== undefined,
		);
		const nested =
			field.kind === "group" || field.kind === "rows"
				? textKeysOf(field.fields)
				: field.kind === "languages"
					? textKeysOf([field.item])
					: [];
		return [...own, ...nested];
	});
}

/**
 * The text of each key: the plugin's message, resolved from its source whether or not the plugin runs,
 * or the key itself when the plugin does not own it.
 */
export function textsOf(
	id: PluginId,
	sourceId: number,
	fields: readonly Field[],
	modules?: typeof pluginMessageModules,
): Record<string, string> {
	const texts: Record<string, string> = {};
	for (const key of textKeysOf(fields)) {
		const message = pluginMessageOf(id, key, modules);
		texts[key] = message
			? textInSources(message, [sourceId, CORE_SOURCE])
			: key;
	}
	return texts;
}

/**
 * The admin settings of one bundled plugin, or undefined when it declares no global settings. `settings`
 * binds the plugin's schemas to the instance's store (`settingsStore().forPlugin` by default).
 */
export async function adminSettingsOf(
	entry: BundledManifest,
	settings: (id: PluginId, schemas: SettingsSchemaSet) => PluginSettings = (
		id,
		schemas,
	) => settingsStore().forPlugin(id, schemas),
	modules?: typeof pluginMessageModules,
): Promise<AdminSettings | undefined> {
	const declared = entry.manifest.settings;
	const schema = declared?.global;
	if (!declared || !schema) return undefined;
	const id = entry.id as PluginId;
	const fields = settingsFields(schema);
	const view = await settings(id, declared).global.view();
	return {
		fields,
		values: view.values,
		secrets: view.secrets,
		texts: textsOf(id, entry.sourceId, fields, modules),
	};
}

/** The admin settings of every bundled plugin that declares global settings, by plugin id. */
export async function allAdminSettings(
	entries: readonly BundledManifest[],
	settings?: Parameters<typeof adminSettingsOf>[1],
	modules?: typeof pluginMessageModules,
): Promise<Record<string, AdminSettings>> {
	const result: Record<string, AdminSettings> = {};
	for (const entry of entries) {
		const found = await adminSettingsOf(entry, settings, modules);
		if (found) result[entry.id] = found;
	}
	return result;
}
