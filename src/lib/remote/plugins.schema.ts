import * as v from "valibot";

/** The plugin an admin acts on: its id as the catalogue shows it (checked by the commands). */
export const PluginRef = v.object({
	id: v.pipe(v.string(), v.trim(), v.maxLength(200)),
});
export type PluginRef = v.InferOutput<typeof PluginRef>;

/** The global settings of a bundled plugin: the patch of `applyPatch` (`null` clears a value). */
export const SavePluginSettings = v.object({
	id: PluginRef.entries.id,
	patch: v.record(v.string(), v.unknown()),
});
export type SavePluginSettings = v.InferOutput<typeof SavePluginSettings>;
