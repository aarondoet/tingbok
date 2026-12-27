<!--
	Renders the components that plugins added to a slot, in their order, each in its plugin's scope. The app
	renders its own slots with it, and a plugin the ones it declares in its manifest (`<plugin id>/<name>`).
	An entry whose `when` is false is not rendered. Outside the app it renders nothing.
-->
<script lang="ts" generics="Name extends SlotName">
	import { getContext } from "svelte";
	import type { AllSlotProps, SlotName } from "../plugin/context.ts";
	import PluginScope from "./PluginScope.svelte";
	import { type ClientAccess, RUNTIME_CONTEXT } from "./runtime.ts";

	const { name, props }: { name: Name; props?: AllSlotProps[Name] } = $props();

	const runtime = getContext<ClientAccess | undefined>(RUNTIME_CONTEXT);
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
