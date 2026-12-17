/*
 * Runs the server entries of the bundled plugins once, at startup. Their
 * registrations (actions, routes, jobs, events) and hooks are configuration, the same on every
 * instance; what runs is decided later by the activation. A plugin whose `setup` throws, or that
 * leaves a declared action undefined, does not run on this instance. Its exports are what `setup`
 * returned, and other plugins reach them through `plugins` only while the plugin runs.
 */
import type { Logger } from "../log/index.ts";
import type { PluginId } from "../plugin/id.ts";
import type { PluginManifest } from "../plugin/manifest.ts";
import type { ActionDeclarations, ServerContext } from "../plugin/context.ts";
import {
	exportsSeenBy,
	type PluginAccess,
	type PluginExports,
} from "../plugin/exports.ts";
import { satisfiesRange } from "../plugin/version.ts";

/**
 * The parts of the host's registrations that setup uses. The host passes its own registrations, so
 * the setup needs no host import; `R` is what a plugin's registrar returns.
 */
export interface SetupRegistrations<R> {
	registrar(plugin: PluginId, declared: readonly string[]): R;
	/** The declared actions that the plugin's setup did not define. */
	missingActions(plugin: PluginId, declared: readonly string[]): string[];
}

/** A bundled plugin's server entry, as the setup runs it. */
export type SetupEntry = {
	id: PluginId;
	version: string;
	manifest: PluginManifest;
	/** The declared actions and the setup: the parts of a server entry the host uses. */
	entry: {
		actions: ActionDeclarations;
		/** The action that loads the data of each client page (see `PageLoads`). */
		pages?: { readonly [path: string]: { readonly load: string } };
		setup(ctx: ServerContext): unknown;
	};
};

/** What the host knows about the plugins while their exports are read. */
export type ServerPluginsDeps = {
	/** Whether the plugin is active on this instance (the activation decides). */
	isActive(id: PluginId): boolean;
	/** The bundled version of a plugin. */
	versionOf(id: PluginId): string | undefined;
	/** The range a consumer declares for a dependency, if it declares one. */
	declaredRange(consumer: PluginId, id: PluginId): string | undefined;
	/**
	 * Called when a consumer reads another plugin's exports without declaring it in its dependencies: a
	 * development-time warning (the read still works, as the host allows it).
	 */
	undeclared?(consumer: PluginId, id: PluginId): void;
};

/** The exports of the plugins whose setup ran, and the plugins whose setup failed. */
export class ServerPlugins {
	readonly #exports = new Map<PluginId, unknown>();
	readonly #failed = new Map<PluginId, string>();

	constructor(private readonly deps: ServerPluginsDeps) {}

	/** Whether the plugin's setup failed on this instance. */
	isFailed(id: PluginId): boolean {
		return this.#failed.has(id);
	}

	/** The plugins whose setup failed, with the reason. */
	failures(): ReadonlyMap<PluginId, string> {
		return this.#failed;
	}

	/** Records the exports a setup returned (nothing when it returned nothing). */
	setExports(id: PluginId, exported: unknown): void {
		if (exported !== undefined) this.#exports.set(id, exported);
	}

	/** Records that a setup failed: the plugin does not run here. */
	fail(id: PluginId, reason: string): void {
		this.#failed.set(id, reason);
	}

	/**
	 * Forgets a plugin's exports and failure before its setup runs again (development reload): a plugin
	 * whose last setup failed runs again once the new setup succeeds.
	 */
	reset(id: PluginId): void {
		this.#failed.delete(id);
		this.#exports.delete(id);
	}

	/**
	 * Version-aware access to the exports of the running plugins, for a plugin (`consumer`). The
	 * consumer's declared range is the default, as on the client.
	 */
	access(consumer: PluginId): PluginAccess<PluginExports> {
		const usable = (id: PluginId) =>
			!this.isFailed(id) && this.deps.isActive(id);
		const version = (id: PluginId): string | undefined =>
			usable(id) ? this.deps.versionOf(id) : undefined;
		return {
			get: (id, options) => {
				if (
					id !== consumer &&
					this.deps.declaredRange(consumer, id) === undefined
				) {
					this.deps.undeclared?.(consumer, id);
				}
				const current = version(id);
				if (current === undefined) return undefined;
				// An explicit `version` (null and true included) replaces the declared range.
				const range =
					options?.version !== undefined
						? options.version
						: this.deps.declaredRange(consumer, id);
				const accepted =
					range === undefined ||
					range === true ||
					range === null ||
					range === "*" ||
					satisfiesRange(current, range);
				return accepted
					? (exportsSeenBy(this.#exports.get(id), consumer) as ReturnType<
							PluginAccess["get"]
						>)
					: undefined;
			},
			version,
			satisfies: (id, range) => {
				const current = version(id);
				return current !== undefined && satisfiesRange(current, range);
			},
		} as PluginAccess<PluginExports>;
	}
}

export type SetUpServersDeps<R> = {
	entries: readonly SetupEntry[];
	registrations: SetupRegistrations<R>;
	plugins: ServerPlugins;
	/** The server context of one plugin, from its registrations and the plugin access. */
	context(
		entry: SetupEntry,
		registrations: R,
		plugins: PluginAccess<PluginExports>,
	): ServerContext;
	log: Pick<Logger, "error">;
};

/** Runs every entry's setup, in build order. A failed setup is recorded and logged, and the others go on. */
export async function setUpServers<R>({
	entries,
	registrations,
	plugins,
	context,
	log,
}: SetUpServersDeps<R>): Promise<void> {
	for (const entry of entries) {
		const declared = Object.keys(entry.entry.actions);
		const registered = registrations.registrar(entry.id, declared);
		try {
			const exported = await entry.entry.setup(
				context(entry, registered, plugins.access(entry.id)),
			);
			const missing = registrations.missingActions(entry.id, declared);
			if (missing.length > 0) {
				throw new Error(
					`The declared actions were not defined: ${missing.join(", ")}`,
				);
			}
			plugins.setExports(entry.id, exported);
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			plugins.fail(entry.id, reason);
			log.error(
				{ plugin: entry.id, err: error },
				"A plugin's server setup failed; the plugin does not run on this instance",
			);
		}
	}
}
