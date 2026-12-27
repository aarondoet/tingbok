/*
 * What plugins export to each other. A plugin augments these interfaces so that
 * `ctx.plugins.get("builtin:calendar")` is typed with the version it builds against:
 *
 * ```ts
 * declare module "@tingbok/plugin-sdk" {
 *   interface PluginExports {
 *     "builtin:calendar": { listEvents(range: DateRange): Promise<CalendarEvent[]> };
 *   }
 *   interface PluginClientExports {
 *     "builtin:calendar": { CalendarPicker: Component<PickerProps> };
 *   }
 * }
 * ```
 */
import type { PluginId } from "./id.ts";

/** The server-side public API of each plugin, by plugin id. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- augmented by plugins
export interface PluginExports {}

/**
 * The browser-side public API of each plugin: functions, Svelte components and snippets. They
 * must not import host-private modules and must be SSR-safe.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- augmented by plugins
export interface PluginClientExports {}

/** `version` option of `PluginAccess.get`: a range, or `true`/`null` for any version. */
export type VersionOption = string | true | null;

/** The exports of plugin `Id` in the map `E`, or `unknown` for a plugin without typed exports. */
export type ExportsOf<E, Id extends PluginId> = Id extends keyof E
	? E[Id]
	: unknown;

/**
 * Version-aware, typed access to other plugins' exports: `ctx.plugins` on the server and in the
 * browser (`E` is `PluginExports` or `PluginClientExports`).
 *
 * `get` is `undefined` when the plugin is absent, disabled or outside the effective range: an
 * explicit `version`; `true`, `null` or `"*"` for any version; omitted, the range declared for
 * that id in the consumer's own `dependencies`, else any version.
 */
export interface PluginAccess<E = PluginExports> {
	get<Id extends PluginId>(
		id: Id,
		options?: { version?: VersionOption },
	): ExportsOf<E, Id> | undefined;
	/** The installed and enabled version, whatever the ranges; `undefined` if absent or disabled. */
	version(id: PluginId): string | undefined;
	/** Whether the installed and enabled version satisfies `range`. */
	satisfies(id: PluginId, range: string): boolean;
}

/** `ctx.plugins` on the server. */
export interface ServerPluginAccess extends PluginAccess {
	/**
	 * Registers something with another plugin, such as a way to send mail: `register` gets its exports once on every
	 * instance, also while that plugin is off, so it is all in place when an admin switches it on. Call it in `setup`,
	 * and only register code in it: that plugin may be off, so nothing else of it may be used. Nothing happens when
	 * the plugin is not installed or its version is outside the range you declare.
	 */
	extend<Id extends PluginId>(
		id: Id,
		register: (exports: ExportsOf<PluginExports, Id>) => void,
	): void;
}

const CALLER_EXPORTS = Symbol("tingbok.callerExports");

/**
 * Exports that depend on the plugin reading them. A setup returns `exportsFor((caller) => api)` instead of a
 * plain object: the host calls `factory` once per consumer (`ctx.plugins.get` in the consumer's context) and
 * keeps the result, so the API can check who is calling (an owner writes only its own records).
 */
export interface CallerExports<E> {
	readonly [CALLER_EXPORTS]: (caller: PluginId) => E;
}

/** Exports built per consumer: `factory` receives the id of the plugin that reads them. */
export function exportsFor<E>(
	factory: (caller: PluginId) => E,
): CallerExports<E> {
	const views = new Map<PluginId, E>();
	return {
		[CALLER_EXPORTS]: (caller) => {
			let view = views.get(caller);
			if (view === undefined) {
				view = factory(caller);
				views.set(caller, view);
			}
			return view;
		},
	};
}

/** The exports a consumer sees: a per-consumer export resolves for `caller`, anything else is returned as is. */
export function exportsSeenBy(stored: unknown, caller: PluginId): unknown {
	if (
		typeof stored === "object" &&
		stored !== null &&
		CALLER_EXPORTS in stored
	) {
		return (stored as CallerExports<unknown>)[CALLER_EXPORTS](caller);
	}
	return stored;
}
