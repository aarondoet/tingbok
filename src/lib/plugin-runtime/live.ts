/*
 * The plugins this instance runs, kept in step with the stored enablement (SPEC §8.2, §3.5 S3; P3-9).
 * `startPluginActivation` builds the registry and the activation once the permissions and the bus are
 * up; every enable, disable or purge on any instance publishes a `plugin` message, and this instance
 * re-reads the enablement then. Requests also re-read it after a safety-net time to live, so a lost
 * message cannot leave the instance behind for long.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import type { GenericSchema } from "valibot";
import { meta } from "#lib/i18n/generated/meta.js";
import type { Handle } from "@sveltejs/kit/hooks";
import { Temporal } from "#lib/time/temporal.ts";
import { bus } from "../server/bus/index.ts";
import type { Config } from "../server/config.ts";
import type { Database } from "../server/db/client.ts";
import { db } from "../server/db/index.ts";
import { logger } from "../server/log.ts";
import { corePermissions } from "../server/permissions/core.ts";
import { rebuildPermissionRegistry } from "../server/permissions/index.ts";
import { setActiveSources } from "../server/i18n.ts";
import {
	type Activation,
	PluginActivation,
	type PluginRow,
} from "./activation.ts";
import { bundled, bundledInfo, installedOf, sourceOf } from "./bundled.ts";
import { catalogue, type PluginView } from "./catalogue.ts";
import { hookEngine, setActivePlugins } from "./instance.ts";
import { PluginRegistry } from "./registry.ts";
import type { CommandDeps } from "./admin.ts";
import { closePluginPool, provisionPlugin, purgePlugin } from "./db.ts";

/** How long a request trusts the activation it last read (the safety net behind the bus). */
export const ACTIVATION_TTL = Temporal.Duration.from({ seconds: 30 });

type Live = { activation: PluginActivation; registry: PluginRegistry };
let live: Live | undefined;

function current(): Live {
	if (!live)
		throw new Error(
			"The plugin activation was used before startPluginActivation()",
		);
	return live;
}

/** Message sources that no bundled plugin owns (a test-only translation of core), kept active. */
function unownedSources(): number[] {
	const owned = new Set(bundled.map((entry) => entry.sourceId));
	return Object.keys(meta.defined)
		.map(Number)
		.filter((id) => id !== 0 && !owned.has(id))
		.sort((a, b) => b - a);
}

/** The enablement rows and the epoch, read from the database. */
async function readEnablement(
	database: Database = db(),
): Promise<{ epoch: number; rows: PluginRow[] }> {
	const [states, activationRow] = await Promise.all([
		database.query.pluginState.findMany({
			columns: {
				pluginId: true,
				enabled: true,
				installedVersion: true,
				enableSeq: true,
			},
		}),
		database.query.pluginActivation.findFirst({
			where: { id: true },
			columns: { epoch: true },
		}),
	]);
	return {
		epoch: activationRow?.epoch ?? 0,
		rows: states.map((row) => ({
			pluginId: row.pluginId as PluginId,
			enabled: row.enabled,
			installedVersion: row.installedVersion,
			enableSeq: row.enableSeq,
		})),
	};
}

/** Makes an activation the one this instance runs: plugin order, message sources, and routes. */
function applyActivation(activation: Activation): void {
	setActivePlugins(activation.order);
	setActiveSources(activation.sources, activation.epoch);
}

/**
 * Builds the instance's registry and activation and loads the enablement. Call it once, after the
 * permissions and the bus have started; it subscribes to the `plugin` channel and resyncs with the
 * bus, so every instance follows every change.
 */
export async function startPluginActivation(): Promise<Activation> {
	const registry = new PluginRegistry(installedOf(), {
		base: [corePermissions],
		rebuildPermissions: (plugins) => rebuildPermissionRegistry(plugins),
		warn: (message, details) => logger.warn(details, message),
	});
	const activation = new PluginActivation({
		sourceOf,
		unowned: unownedSources(),
		read: () => readEnablement(),
		registry,
		apply: applyActivation,
		clock: () => Temporal.Now.instant(),
		ttl: ACTIVATION_TTL,
	});
	live = { activation, registry };
	const refresh = () =>
		void activation.refresh().catch((error: unknown) => {
			logger.error({ err: error }, "The plugin enablement could not be read");
		});
	bus().subscribe("plugin", refresh);
	bus().onResync(refresh);
	return activation.refresh();
}

/** The activation this instance runs, after a fresh read when the last one is old. */
export function ensurePluginActivation(): Promise<Activation> {
	return current().activation.ensure();
}

/** Re-reads the enablement now (after a change on this instance). */
export function refreshPluginActivation(): Promise<Activation> {
	return current().activation.refresh();
}

/** The activation as last read (no database access). */
export function currentActivation(): Activation {
	return current().activation.current;
}

/** The registry of the installed plugins, with the resolution of the last read. */
export function pluginRegistry(): PluginRegistry {
	return current().registry;
}

/** The commands' dependencies on this instance (enablement, purge, bus and hooks). */
export function commandDeps(config: Config): CommandDeps {
	return {
		database: db(),
		registry: pluginRegistry(),
		bundled: (id: PluginId) => bundledInfo(id),
		provision: (id, folder) => provisionPlugin(config, id, folder),
		hook: (name, pluginId, tx) => hookEngine.run(name, { pluginId }, { tx }),
		publish: (tx, epoch) => bus().publish(tx, "plugin", String(epoch)),
		refresh: () => refreshPluginActivation(),
		closePool: (id) => closePluginPool(id),
		purge: (id, actor) => purgePlugin(config, id, actor),
		rows: async () => (await readEnablement()).rows,
	};
}

/** The request hook: a request runs with the activation as current as the safety net allows. */
export const handleActivation: Handle = async ({ event, resolve }) => {
	await ensurePluginActivation();
	return resolve(event);
};

/** The admin's view of every bundled plugin, with the enablement as stored now. */
export async function pluginCatalogue(): Promise<{
	epoch: number;
	plugins: PluginView[];
}> {
	const [{ rows }, activation] = [await readEnablement(), currentActivation()];
	return {
		epoch: activation.epoch,
		plugins: catalogue({
			plugins: bundled.map((entry) => ({
				manifest: entry.manifest,
				title: entry.manifest.title(),
				description: entry.manifest.description(),
				hasMigrations: bundledInfo(entry.id as PluginId)?.folder !== undefined,
			})),
			rows,
			resolution: activation.resolution,
		}),
	};
}

/** The Valibot schema of a bundled plugin's global settings, if it declares any. */
export function globalSettingsSchema(id: PluginId): GenericSchema | undefined {
	return bundled.find((entry) => entry.id === id)?.manifest.settings?.global;
}
