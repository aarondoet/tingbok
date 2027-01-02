/**
 * Browser helpers for a plugin's Svelte components: `usePlugin`, `usePluginVersion` and `usePluginAccess`, and
 * `Slot` and `Replaceable`, with which a plugin opens its own pages and cards to other plugins, and `useLive`, which
 * tells a component that something changed.
 * `RUNTIME_CONTEXT`, `SCOPE_CONTEXT` and `ClientAccess` are the contract the host implements.
 *
 * ```svelte
 * <script lang="ts">
 *   import { usePlugin } from "@tingbok/plugin-sdk/client";
 *   const calendar = usePlugin("builtin:calendar");
 * </script>
 * {#if calendar}<calendar.CalendarPicker />{:else}…{/if}
 * ```
 */
export {
	actionsClientOf,
	usePlugin,
	usePluginAccess,
	usePluginActions,
	usePluginVersion,
} from "./use-plugin.ts";
export type { UsePluginOptions } from "./use-plugin.ts";
export { type LiveUpdates, useLive } from "./use-live.svelte.ts";
export {
	RUNTIME_CONTEXT,
	SCOPE_CONTEXT,
	type AnyComponent,
	type ClientAccess,
	type LiveListener,
	type LiveSource,
	type OverrideLayer,
	type SlotEntry,
} from "./runtime.ts";
export { default as PluginScope } from "./PluginScope.svelte";
export { default as Replaceable } from "./Replaceable.svelte";
export { default as Slot } from "./Slot.svelte";
export { lazy } from "./lazy.ts";
