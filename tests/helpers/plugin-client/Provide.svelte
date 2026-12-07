<!-- Test helper: provides a client runtime (and a plugin scope) around one component. -->
<script lang="ts">
	import type { Component } from "svelte";
	import { setContext } from "svelte";
	import type { PluginId } from "@tingbok/plugin-sdk";
	import { RUNTIME_CONTEXT } from "@tingbok/plugin-sdk/client";
	import PluginScope from "#lib/plugin-runtime/client/PluginScope.svelte";
	import type { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";

	const {
		runtime,
		target: Target,
		props = {},
		scope,
	}: {
		runtime?: ClientRuntime;
		// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props
		target: Component<any>;
		props?: Record<string, unknown>;
		scope?: PluginId;
	} = $props();

	if (runtime) setContext(RUNTIME_CONTEXT, runtime);
</script>

{#if scope}
	<PluginScope plugin={scope}>
		<Target {...props} />
	</PluginScope>
{:else}
	<Target {...props} />
{/if}
