<!-- Test helper: a component of a plugin that uses another plugin's export and version. -->
<script lang="ts">
	import type { Component } from "svelte";
	import type { PluginId } from "@tingbok/plugin-sdk";
	import {
		type UsePluginOptions,
		usePlugin,
		usePluginVersion,
	} from "@tingbok/plugin-sdk/client";

	const {
		id,
		options,
		text = "",
	}: { id: PluginId; options?: UsePluginOptions; text?: string } = $props();

	const exported = usePlugin(id, options) as
		{ Picker: Component<{ text: string }> } | undefined;
	const version = usePluginVersion(id);
</script>

<p data-version={version ?? "none"}>
	{#if exported}
		<exported.Picker {text} />
	{:else}
		<span data-fallback></span>
	{/if}
</p>
