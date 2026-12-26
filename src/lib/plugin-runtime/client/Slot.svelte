<!--
	Renders the components a plugin added to a named slot, in their order, each in its plugin's scope.
	An entry whose `when` is false is not rendered. Without a client runtime (outside the app) it
	renders nothing.
-->
<script lang="ts" generics="Name extends SlotName">
	import { getContext } from "svelte";
	import type { SlotName, SlotProps } from "@tingbok/plugin-sdk";
	import { RUNTIME_CONTEXT } from "@tingbok/plugin-sdk/client";
	import PluginScope from "./PluginScope.svelte";
	import type { ClientRuntime } from "./runtime.ts";

	const { name, props }: { name: Name; props?: SlotProps[Name] } = $props();

	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);
</script>

{#if runtime}
	{#each runtime.slots(name) as entry (entry)}
		{#if entry.when?.() ?? true}
			{const Entry = $derived(entry.component)}
			<PluginScope plugin={entry.plugin}>
				<Entry {...props} />
			</PluginScope>
		{/if}
	{/each}
{/if}
