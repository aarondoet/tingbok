<!--
	Test helper: a component that keeps its access with usePluginAccess and reads it in derived values,
	as a plugin's component does. It reads again after it has initialised, which usePlugin cannot.
-->
<script lang="ts">
	import type { Component } from "svelte";
	import { onMount } from "svelte";
	import type { PluginId } from "@tingbok/plugin-sdk";
	import { usePluginAccess } from "@tingbok/plugin-sdk/client";

	const { id, text = "" }: { id: PluginId; text?: string } = $props();

	const access = usePluginAccess();
	let reads = $state(0);
	onMount(() => {
		reads += 1;
	});
	const exported = $derived.by(() => {
		void reads;
		return access.get(id) as
			{ Picker: Component<{ text: string }> } | undefined;
	});
	const version = $derived(access.version(id));
	const compatible = $derived(access.satisfies(id, "^1.0.0"));
</script>

<p data-version={version ?? "none"} data-compatible={String(compatible)}>
	{#if exported}
		<exported.Picker {text} />
	{:else}
		<span data-fallback></span>
	{/if}
</p>
