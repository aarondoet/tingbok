/*
 * `pluginActions(id)`: the typed client of a plugin's actions, for host code and the browser. Each call goes
 * through the `callPluginAction` remote function, so the server validates the input and checks the action's
 * permission. The types come from the plugin's declared actions (the generated `PluginActions`).
 */
import {
	createActionsClient,
	type PluginActions,
	type PluginId,
} from "@tingbok/plugin-sdk";
import { callPluginAction } from "#lib/remote/plugin-actions.remote.ts";

export function pluginActions<Id extends PluginId & keyof PluginActions>(
	plugin: Id,
) {
	return createActionsClient(plugin, (id, name, input) =>
		callPluginAction({ plugin: id, name, input }),
	);
}
