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
