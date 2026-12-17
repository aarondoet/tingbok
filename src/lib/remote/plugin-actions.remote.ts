import { callAction } from "#lib/plugin-runtime/actions.ts";
import {
	registrations,
	runInPluginTransaction,
} from "#lib/plugin-runtime/instance.ts";
import { db } from "#lib/server/db/index.ts";
import { clientAddressOf } from "#lib/server/client-address.ts";
import { resourceRefsOf } from "#lib/server/permissions/resources.ts";
import { remoteCommand } from "#lib/server/remote-functions.ts";
import { CallPluginAction } from "./plugin-actions.schema.ts";

/**
 * Calls a plugin's action. Each action declares its own permission, which is checked before its handler
 * runs (`callAction`), so this function cannot name one permission up front. It opens no transaction of
 * its own: the handler runs in one transaction on the plugin's connection.
 */
export const callPluginAction = remoteCommand(
	CallPluginAction,
	{
		noPermission:
			"each action checks its own permission before its handler runs",
		write: false,
	},
	({ plugin, name, input }, { actor, policy, event }) =>
		callAction({
			registrations,
			transact: runInPluginTransaction,
			plugin,
			name,
			input,
			actor,
			policy,
			clientAddress: clientAddressOf(event.getClientAddress),
			...resourceRefsOf(db),
		}),
);
