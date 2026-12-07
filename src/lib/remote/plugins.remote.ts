import {
	disablePlugin,
	enablePlugin,
	PluginCommandError,
	purgePluginData,
} from "#lib/plugin-runtime/admin.ts";
import { commandDeps } from "#lib/plugin-runtime/live.ts";
import { type AuditActor, auditRequestOf } from "#lib/server/audit/log.ts";
import { raise } from "#lib/server/errors.ts";
import { remoteForm } from "#lib/server/remote-functions.ts";
import { config } from "#lib/server/startup.ts";
import { PluginRef } from "./plugins.schema.ts";

/**
 * Maps a command's refusal to the typed error of the request. Any other error propagates unchanged.
 */
function refused(error: unknown): never {
	if (error instanceof PluginCommandError) raise(error.code);
	throw error;
}

/** The audit actor of a signed-in admin, as the audit log records users. */
function actorOf(user: { id: string } | null | undefined): AuditActor {
	return user ? { kind: "user", id: user.id } : { kind: "anonymous" };
}

/**
 * Enables a bundled plugin on every instance (`core:plugin.manage`). The change runs its own
 * transaction (the epoch, the state, the hook and the audit entry), so the handler opens none.
 * Works as a plain form post without JavaScript.
 */
export const enable = remoteForm(
	PluginRef,
	{ permission: "core:plugin.manage", write: false },
	async ({ id }, { event }) => {
		try {
			return await enablePlugin(commandDeps(config()), {
				id,
				actor: actorOf(event.locals.user),
				request: auditRequestOf(event),
			});
		} catch (error) {
			return refused(error);
		}
	},
);

/**
 * Disables a plugin on every instance (`core:plugin.manage`); its data is kept. Plugins that depend
 * on it stop with it, and the result names them.
 */
export const disable = remoteForm(
	PluginRef,
	{ permission: "core:plugin.manage", write: false },
	async ({ id }, { event }) => {
		try {
			return await disablePlugin(commandDeps(config()), {
				id,
				actor: actorOf(event.locals.user),
				request: auditRequestOf(event),
			});
		} catch (error) {
			return refused(error);
		}
	},
);

/**
 * Removes a disabled plugin's data and settings (`core:plugin.manage`). The purge is audited.
 */
export const purge = remoteForm(
	PluginRef,
	{ permission: "core:plugin.manage", write: false },
	async ({ id }, { event }) => {
		try {
			await purgePluginData(commandDeps(config()), {
				id,
				actor: actorOf(event.locals.user),
			});
		} catch (error) {
			refused(error);
		}
	},
);
