/**
 * Browser helpers for a plugin's Svelte components: `usePlugin`, `usePluginVersion` and `usePluginAccess`.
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
	usePlugin,
	usePluginAccess,
	usePluginActions,
	usePluginVersion,
} from "./use-plugin.ts";
export type { UsePluginOptions } from "./use-plugin.ts";
export {
	RUNTIME_CONTEXT,
	SCOPE_CONTEXT,
	type ClientAccess,
} from "./runtime.ts";
