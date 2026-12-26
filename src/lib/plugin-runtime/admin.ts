/*
 * Enabling, disabling and purging plugins. Each change is one transaction
 * that bumps the activation epoch (the row lock serialises concurrent changes), writes the enablement,
 * the audit entry and the `plugin.enable` / `plugin.disable` hook event, and publishes a `plugin` bus
 * message; every instance (this one included) then re-reads the enablement. The plugin's migrations
 * run before the transaction, under their own advisory lock, so a failing migration leaves the
 * plugin disabled. The functions take their dependencies, so the rules are testable without a database.
 */
import { eq, sql } from "drizzle-orm";
import {
	HookAbort,
	PLUGIN_ID_PATTERN,
	type PluginId,
} from "@tingbok/plugin-sdk";
import { auditPluginEnablement } from "../server/audit/core.ts";
import { emit } from "../server/outbox/index.ts";
import type { AuditActor, AuditRequest } from "../server/audit/log.ts";
import type { Database, Transaction } from "../server/db/client.ts";
import { pluginActivation, pluginState } from "../server/db/schema/index.ts";
import type { PluginRow } from "@tingbok/plugin-sdk/runtime";
import type {
	BlockReason,
	PluginRegistry,
	Resolution,
} from "@tingbok/plugin-sdk/runtime";

/** A change the admin asked for could not be made. The `code` maps to a typed error. */
export class PluginCommandError extends Error {
	constructor(
		readonly code:
			| "plugin-not-found"
			| "plugin-blocked"
			| "plugin-migration-failed"
			| "plugin-still-enabled"
			| "plugin-has-dependants"
			| "hook-aborted",
		readonly reasons: readonly BlockReason[] = [],
		/** The running plugins that need the plugin (`plugin-has-dependants`). */
		readonly dependants: readonly PluginId[] = [],
		/** Why another plugin refused the change (`hook-aborted`), in the language of the request. */
		readonly refusal?: string,
	) {
		super(code);
		this.name = "PluginCommandError";
	}
}

/** The bundled plugin's build facts the commands need. */
export type BundledPlugin = { version: string; folder: string | undefined };

export type CommandDeps = {
	database: Database;
	/** The resolution of a set of enabled plugins, previewed before a change. */
	registry: Pick<PluginRegistry, "resolve">;
	/** The bundled plugin with this id, if the build includes it. */
	bundled(id: PluginId): BundledPlugin | undefined;
	/** Creates the plugin's schema and runs its migrations (`provisionPlugin`). */
	provision(id: PluginId, folder: string | undefined): Promise<unknown>;
	/** Asks the `before` handlers of the change; one that refuses it throws `HookAbort`. */
	ask(
		name: "plugin.enable" | "plugin.disable",
		pluginId: PluginId,
	): Promise<unknown>;
	/** Runs the `plugin.enable` / `plugin.disable` hook; its after-event is recorded in `tx`. */
	hook(
		name: "plugin.enable" | "plugin.disable",
		pluginId: PluginId,
		tx: Transaction,
	): Promise<unknown>;
	/** Publishes the epoch on the `plugin` channel, delivered only if `tx` commits. */
	publish(tx: Transaction, epoch: number): Promise<void>;
	/** Re-reads and applies the enablement on this instance, after the commit. */
	refresh(): Promise<unknown>;
	/** Closes the plugin's database pool on this instance (after a disable). */
	closePool(id: PluginId): Promise<void>;
	/** Removes a disabled plugin's data (`purgePlugin`). */
	purge(id: PluginId, actor: AuditActor): Promise<unknown>;
	/** The stored enablement rows. */
	rows(): Promise<PluginRow[]>;
};

export type ChangeResult = {
	/** The activation epoch after the change. */
	epoch: number;
	/** The plugins that start (enable) or stop (disable) with the change, besides this one. */
	cascade: PluginId[];
};

/** The plugin id, checked against the id format; anything else is simply not a plugin. */
function checkedId(id: string): PluginId {
	if (!PLUGIN_ID_PATTERN.test(id)) {
		throw new PluginCommandError("plugin-not-found");
	}
	return id as PluginId;
}

/** Asks the other plugins whether the change may be made; throws `hook-aborted` with the reason of the one that refuses. */
async function askPlugins(
	deps: CommandDeps,
	name: "plugin.enable" | "plugin.disable",
	id: PluginId,
): Promise<void> {
	try {
		await deps.ask(name, id);
	} catch (caught) {
		if (!(caught instanceof HookAbort)) throw caught;
		throw new PluginCommandError("hook-aborted", [], [], caught.reason());
	}
}

/** The ids the admin has enabled. */
function enabledIds(rows: readonly PluginRow[]): Set<PluginId> {
	return new Set(rows.filter((row) => row.enabled).map((row) => row.pluginId));
}

/** The plugins that run in a resolution, minus `except`. */
function runningExcept(resolution: Resolution, except: PluginId): PluginId[] {
	return resolution.order.filter((id) => id !== except);
}

/**
 * Enables a plugin. Refused when it is not bundled, or when the registry would not run it (its
 * required dependencies are missing, disabled or out of range, or it conflicts with a running
 * plugin): the error carries the reasons. Enabling a running plugin changes nothing.
 */
export async function enablePlugin(
	deps: CommandDeps,
	{
		id,
		actor,
		request,
	}: { id: string; actor: AuditActor; request?: AuditRequest },
): Promise<ChangeResult> {
	const pluginId = checkedId(id);
	const bundled = deps.bundled(pluginId);
	if (!bundled) throw new PluginCommandError("plugin-not-found");
	const rows = await deps.rows();
	const before = deps.registry.resolve(enabledIds(rows));
	if (before.order.includes(pluginId)) {
		return { epoch: await currentEpoch(deps.database), cascade: [] };
	}
	const requested = enabledIds(rows);
	requested.add(pluginId);
	const after = deps.registry.resolve(requested);
	const state = after.states.get(pluginId);
	if (state?.status !== "enabled") {
		throw new PluginCommandError(
			"plugin-blocked",
			state?.status === "blocked" ? state.reasons : [],
		);
	}
	await askPlugins(deps, "plugin.enable", pluginId);
	try {
		await deps.provision(pluginId, bundled.folder);
	} catch {
		throw new PluginCommandError("plugin-migration-failed");
	}
	const cascade = runningExcept(after, pluginId).filter(
		(id) => !before.order.includes(id),
	);
	// raw-sql: the enable sequence, a value per enable; a conflicting row takes a new value too, which only leaves a gap.
	const nextSeq = sql`nextval('plugin_enable_seq')`;
	// raw-sql: the database clock stamps the row, as every other row of the schema does.
	const clock = sql`now()`;
	const epoch = await deps.database.transaction(async (tx) => {
		const next = await bumpEpoch(tx);
		await tx
			.insert(pluginState)
			.values({
				pluginId,
				enabled: true,
				installedVersion: bundled.version,
				enableSeq: nextSeq,
			})
			.onConflictDoUpdate({
				target: pluginState.pluginId,
				set: {
					enabled: true,
					installedVersion: bundled.version,
					enableSeq: nextSeq,
					updatedAt: clock,
				},
			});
		await deps.hook("plugin.enable", pluginId, tx);
		await emit(tx, {
			name: "core:plugin.enabled",
			payload: { pluginId, version: bundled.version },
		});
		await auditPluginEnablement(
			tx,
			{
				plugin: pluginId,
				enabled: true,
				version: bundled.version,
				epoch: next,
				cascade,
				request,
			},
			actor,
		);
		await deps.publish(tx, next);
		return next;
	});
	await deps.refresh();
	return { epoch, cascade };
}

/**
 * Disables a plugin. Its data is kept; only a purge removes it. A running plugin that needs it as a
 * required dependency blocks the change (`plugin-has-dependants`, naming them): the admin disables
 * those first. Plugins that list it as optional keep running and degrade (the admin page warns).
 * Another plugin may refuse the change (`hook-aborted`, with its reason); `force` makes it anyway.
 */
export async function disablePlugin(
	deps: CommandDeps,
	{
		id,
		actor,
		request,
		force = false,
	}: {
		id: string;
		actor: AuditActor;
		request?: AuditRequest;
		force?: boolean;
	},
): Promise<ChangeResult> {
	const pluginId = checkedId(id);
	const rows = await deps.rows();
	const row = rows.find((r) => r.pluginId === pluginId);
	if (!row && !deps.bundled(pluginId)) {
		throw new PluginCommandError("plugin-not-found");
	}
	if (!row?.enabled) {
		return { epoch: await currentEpoch(deps.database), cascade: [] };
	}
	const requested = enabledIds(rows);
	requested.delete(pluginId);
	const before = deps.registry.resolve(enabledIds(rows));
	const after = deps.registry.resolve(requested);
	const cascade = runningExcept(before, pluginId).filter(
		(id) => !after.order.includes(id),
	);
	if (cascade.length > 0) {
		throw new PluginCommandError("plugin-has-dependants", [], cascade);
	}
	if (!force) await askPlugins(deps, "plugin.disable", pluginId);
	// raw-sql: the database clock stamps the row, as every other row of the schema does.
	const clock = sql`now()`;
	const epoch = await deps.database.transaction(async (tx) => {
		const next = await bumpEpoch(tx);
		await tx
			.update(pluginState)
			.set({ enabled: false, updatedAt: clock })
			.where(eq(pluginState.pluginId, pluginId));
		await deps.hook("plugin.disable", pluginId, tx);
		await auditPluginEnablement(
			tx,
			{
				plugin: pluginId,
				enabled: false,
				version: row.installedVersion,
				epoch: next,
				cascade,
				request,
			},
			actor,
		);
		await deps.publish(tx, next);
		return next;
	});
	await deps.refresh();
	await deps.closePool(pluginId);
	return { epoch, cascade };
}

/**
 * Removes a disabled plugin's data: its schema and login, and the settings stored for it. A plugin
 * that is enabled cannot be purged; a plugin that is no longer bundled can (its data is still
 * there). The purge is audited (`core:plugin.purged`).
 */
export async function purgePluginData(
	deps: CommandDeps,
	{ id, actor }: { id: string; actor: AuditActor },
): Promise<void> {
	const pluginId = checkedId(id);
	const row = (await deps.rows()).find((r) => r.pluginId === pluginId);
	if (!row && !deps.bundled(pluginId)) {
		throw new PluginCommandError("plugin-not-found");
	}
	if (row?.enabled) throw new PluginCommandError("plugin-still-enabled");
	await deps.purge(pluginId, actor);
}

/** What the first boot did: whether it ran, the built-ins it enabled, and those it could not enable. */
export type FirstBootResult = {
	ran: boolean;
	enabled: PluginId[];
	skipped: {
		id: PluginId;
		code: PluginCommandError["code"];
		reasons: readonly BlockReason[];
	}[];
};

/**
 * First boot. On a database whose enablement was never stored (no `plugin_state` row
 * and the activation epoch at 0), enables the built-in plugins `ids`, in that order, through `enablePlugin`:
 * each is audited under `actor`, runs its `plugin.enable` hook and bumps the epoch, so the first one
 * enabled has the lowest `enable_seq`. `lock` runs the check and the enabling one at a time across the
 * instances, so the second instance finds the enablement stored and does nothing. A built-in that cannot
 * run (blocked by its dependencies, or its migration fails) stays disabled and is reported; the others go
 * on. A later start never runs it again, whatever the enablement is then.
 */
export async function enableBuiltInsOnFirstBoot(
	deps: CommandDeps,
	{
		ids,
		actor,
		lock,
	}: {
		ids: readonly PluginId[];
		actor: AuditActor;
		lock: <T>(run: () => Promise<T>) => Promise<T>;
	},
): Promise<FirstBootResult> {
	return lock(async () => {
		const rows = await deps.rows();
		if (rows.length > 0 || (await currentEpoch(deps.database)) !== 0) {
			return { ran: false, enabled: [], skipped: [] };
		}
		const result: FirstBootResult = { ran: true, enabled: [], skipped: [] };
		for (const id of ids) {
			try {
				await enablePlugin(deps, { id, actor });
				result.enabled.push(id);
			} catch (error) {
				if (!(error instanceof PluginCommandError)) throw error;
				result.skipped.push({
					id,
					code: error.code,
					reasons: error.reasons,
				});
			}
		}
		return result;
	});
}

/** Increments the activation epoch under the row lock and returns the new value. */
async function bumpEpoch(tx: Transaction): Promise<number> {
	// raw-sql: the increment refers to the column itself; the update takes the row lock that serialises changes.
	const increment = sql`${pluginActivation.epoch} + 1`;
	const [row] = await tx
		.update(pluginActivation)
		.set({ epoch: increment })
		.where(eq(pluginActivation.id, true))
		.returning({ epoch: pluginActivation.epoch });
	return row!.epoch;
}

/** The epoch as it stands, without changing it. */
async function currentEpoch(database: Database): Promise<number> {
	const row = await database.query.pluginActivation.findFirst({
		where: { id: true },
		columns: { epoch: true },
	});
	return row!.epoch;
}
