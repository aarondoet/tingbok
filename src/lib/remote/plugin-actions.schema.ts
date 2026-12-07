import { isPluginId, type PluginId } from "@tingbok/plugin-sdk";
import * as v from "valibot";

/** `callPluginAction`: the plugin, the action's name and its input (validated by the action itself). */
export const CallPluginAction = v.object({
	plugin: v.custom<PluginId>(
		isPluginId,
		"A plugin id has the form namespace:name",
	),
	name: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
	input: v.optional(v.unknown()),
});
