/*
 * Plugin activation (SPEC §8.2, §3.7; P3-9): which plugins run on this instance, in which order and
 * with which message sources, from the stored enablement. The functions here are pure. `PluginActivation`
 * holds the result for one instance: it re-reads the enablement when the bus says it changed, when the
 * bus resyncs, and at the latest after a safety-net time to live (SPEC §3.5 S3).
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import { Temporal } from "#lib/time/temporal.ts";
import type { PluginRegistry, Resolution } from "./registry.ts";

/** One stored enablement row (`plugin_state`). */
export type PluginRow = {
	pluginId: PluginId;
	enabled: boolean;
	installedVersion: string;
	enableSeq: number;
};

/** What an instance runs: the registry's resolution, the order, and the message sources by priority. */
export type Activation = {
	/** The activation epoch the enablement was read at (`plugin_activation.epoch`). */
	epoch: number;
	/** The plugins that run, dependencies first. */
	order: readonly PluginId[];
	/** The message sources of the running plugins, highest priority first; core (source 0) is last. */
	sources: readonly number[];
	resolution: Resolution;
};

/** The message source id of core. */
export const CORE_SOURCE = 0;

/**
 * The message sources in priority order (SPEC §3.7): the running plugins by `enable_seq`, most
 * recently enabled first, then core. A running plugin without a source (no bundled messages) is not in
 * the list. Message sources that no plugin owns (a test-only translation of core) come after the
 * plugins and before core. Ties cannot happen in the database (a sequence), but the order is still total.
 */
export function sourcePriority(
	rows: readonly PluginRow[],
	running: readonly PluginId[],
	sourceOf: (id: PluginId) => number | undefined,
	unowned: readonly number[] = [],
): number[] {
	const seq = new Map(rows.map((row) => [row.pluginId, row.enableSeq]));
	const rank = (id: PluginId) => seq.get(id) ?? 0;
	const ordered = running
		.filter((id) => sourceOf(id) !== undefined)
		.toSorted((a, b) => rank(b) - rank(a) || (a < b ? -1 : 1));
	return [...ordered.map((id) => sourceOf(id)!), ...unowned, CORE_SOURCE];
}

/** The plugins the admin has enabled (before the registry decides which of them can run). */
export function requestedPlugins(rows: readonly PluginRow[]): Set<PluginId> {
	return new Set(rows.filter((row) => row.enabled).map((row) => row.pluginId));
}

export type ActivationDeps = {
	/** The message source of a bundled plugin; undefined when it has none. */
	sourceOf(id: PluginId): number | undefined;
	/** Message sources that no plugin owns, which stay active (SPEC §3.7 test fixtures). */
	unowned: readonly number[];
	/** The stored enablement and the epoch. */
	read(): Promise<{ epoch: number; rows: readonly PluginRow[] }>;
	/** The registry that applies the enablement to the permission registry. */
	registry: Pick<PluginRegistry, "apply">;
	/** Makes the activation the one this instance runs: plugin order, routes, hooks and sources. */
	apply(activation: Activation): void;
	clock: () => Temporal.Instant;
	/** How long a loaded activation is trusted without a re-read. */
	ttl: Temporal.DurationLike;
};

/** The activation of this instance, kept up to date by `refresh` and `ensure`. */
/**
 * The message sources no bundled plugin owns (a test-only translation of core), kept active: every
 * defined source but core's, minus the owned ones, the most recent first.
 */
export function unownedSourcesOf(
	defined: readonly number[],
	owned: readonly number[],
): number[] {
	const taken = new Set(owned);
	return defined
		.filter((id) => id !== CORE_SOURCE && !taken.has(id))
		.toSorted((a, b) => b - a);
}

/** Refreshes in the background: a failed read is logged, not thrown into a bus handler. */
export function refreshInBackground(
	activation: { refresh(): Promise<unknown> },
	log: { error(details: object, message: string): void },
): void {
	void activation.refresh().catch((error: unknown) => {
		log.error({ err: error }, "The plugin enablement could not be read");
	});
}

export class PluginActivation {
	#current: Activation | undefined;
	#loadedAt: Temporal.Instant | undefined;
	#pending: Promise<Activation> | undefined;
	#again = false;

	constructor(private readonly deps: ActivationDeps) {}

	/** The activation of the last refresh. Throws before the first one. */
	get current(): Activation {
		if (!this.#current) {
			throw new Error(
				"The plugin activation was used before its first refresh",
			);
		}
		return this.#current;
	}

	/**
	 * Reads the enablement and applies it. Concurrent calls share one read, so a burst of bus
	 * messages costs one query.
	 */
	refresh(): Promise<Activation> {
		if (this.#pending) {
			// A change that arrived during the read may not be in it: the read runs again.
			this.#again = true;
			return this.#pending;
		}
		this.#pending = this.#run();
		return this.#pending;
	}

	/** Reads until no refresh was requested during a read; the promise resolves with the last read. */
	async #run(): Promise<Activation> {
		try {
			let activation = await this.#load();
			while (this.#again) {
				this.#again = false;
				activation = await this.#load();
			}
			return activation;
		} finally {
			this.#again = false;
			this.#pending = undefined;
		}
	}

	/** The current activation, read again first when the last read is older than the time to live. */
	ensure(): Promise<Activation> {
		if (this.#current && this.#loadedAt) {
			const age = this.deps.clock().since(this.#loadedAt);
			const ttl = Temporal.Duration.from(this.deps.ttl);
			if (Temporal.Duration.compare(age, ttl) < 0) {
				return Promise.resolve(this.#current);
			}
		}
		return this.refresh();
	}

	async #load(): Promise<Activation> {
		const { epoch, rows } = await this.deps.read();
		const resolution = this.deps.registry.apply(requestedPlugins(rows));
		const activation: Activation = {
			epoch,
			order: resolution.order,
			sources: sourcePriority(
				rows,
				resolution.order,
				this.deps.sourceOf,
				this.deps.unowned,
			),
			resolution,
		};
		this.deps.apply(activation);
		this.#current = activation;
		this.#loadedAt = this.deps.clock();
		return activation;
	}
}
