import { error as httpError, redirect } from "@sveltejs/kit";
import { ERROR_STATUS } from "#lib/errors.ts";
import { changePath } from "#lib/plugin-runtime/admin-change.ts";
import {
	disablePlugin,
	enablePlugin,
	PluginCommandError,
	purgePluginData,
} from "#lib/plugin-runtime/admin.ts";
import { bundled } from "#lib/plugin-runtime/bundled.ts";
import { commandDeps } from "#lib/plugin-runtime/live.ts";
import { settingsStore } from "#lib/plugin-runtime/settings-instance.ts";
import { SettingsValidationError } from "#lib/plugin-runtime/settings.ts";
import { type AuditActor, auditRequestOf } from "#lib/server/audit/log.ts";
import { raise } from "#lib/server/errors.ts";
import type { PluginId } from "@tingbok/plugin-sdk";
import { remoteCommand, remoteForm } from "#lib/server/remote-functions.ts";
import { config } from "#lib/server/startup.ts";
import {
	DisablePlugin,
	PluginRef,
	SavePluginSettings,
} from "./plugins.schema.ts";

/**
 * Maps a command's refusal to the typed error of the request. Any other error propagates unchanged.
 */
function refused(error: unknown): never {
	if (error instanceof PluginCommandError) {
		if (error.refusal !== undefined) {
			httpError(ERROR_STATUS["hook-aborted"], {
				code: "hook-aborted",
				message: error.refusal,
			});
		}
		raise(error.code);
	}
	throw error;
}

/** The audit actor of the admin who calls: the permission check has signed them in. */
function adminOf(user: { id: string } | undefined): AuditActor {
	return { kind: "user", id: user!.id };
}

/**
 * Enables a bundled plugin on every instance (`core:plugin.manage`). The change runs its own
 * transaction (the epoch, the state, the hook and the audit entry), so the handler opens none.
 * Works as a plain form post without JavaScript. The outcome is the page it redirects to.
 */
export const enable = remoteForm(
	PluginRef,
	{ permission: "core:plugin.manage", write: false },
	async ({ id }, { event }) => {
		const { cascade } = await enablePlugin(commandDeps(config()), {
			id,
			actor: adminOf(event.locals.user),
			request: auditRequestOf(event),
		}).catch(refused);
		redirect(303, changePath({ id, enabled: true, also: cascade }));
	},
);

/**
 * Disables a plugin on every instance (`core:plugin.manage`); its data is kept. Plugins that depend
 * on it stop with it, and the page it redirects to names them. When another plugin refuses the change,
 * the form gets its reason (`refused`), and the admin may send it again with `force`.
 */
export const disable = remoteForm(
	DisablePlugin,
	{ permission: "core:plugin.manage", write: false },
	async ({ id, force }, { event }) => {
		let cascade: PluginId[];
		try {
			({ cascade } = await disablePlugin(commandDeps(config()), {
				id,
				actor: adminOf(event.locals.user),
				request: auditRequestOf(event),
				force: force !== undefined,
			}));
		} catch (error) {
			if (error instanceof PluginCommandError && error.refusal !== undefined) {
				return { refused: error.refusal };
			}
			return refused(error);
		}
		redirect(303, changePath({ id, enabled: false, also: cascade }));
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
				actor: adminOf(event.locals.user),
			});
			return { purged: true as const };
		} catch (error) {
			return refused(error);
		}
	},
);

/**
 * Saves a bundled plugin's global settings (`core:plugin.manage`). The patch is validated against the
 * plugin's schema in the store's transaction, which audits the change; a value the schema refuses comes
 * back as `issues` for the form, and nothing is stored.
 */
export const saveGlobalSettings = remoteCommand(
	SavePluginSettings,
	{ permission: "core:plugin.manage", write: false },
	async ({ id, patch }, { event }) => {
		const entry = bundled.find((candidate) => candidate.id === id);
		if (!entry) refused(new PluginCommandError("plugin-not-found"));
		try {
			await settingsStore()
				.forPlugin(entry.id as PluginId, entry.manifest.settings ?? {})
				.global.set(patch, {
					actor: adminOf(event.locals.user),
					request: auditRequestOf(event),
					generated: true,
				});
			return { issues: [] };
		} catch (error) {
			if (error instanceof SettingsValidationError) {
				return { issues: error.issues };
			}
			throw error;
		}
	},
);
