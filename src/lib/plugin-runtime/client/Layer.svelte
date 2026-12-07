<!--
	One override layer: renders the plugin's component with the layer below it as `Original`, in the
	plugin's scope. Built by `chainOf` (chain.ts).
-->
<script lang="ts">
	import type { Component } from "svelte";
	import type { PluginId } from "@tingbok/plugin-sdk";
	import PluginScope from "./PluginScope.svelte";

	type Props = {
		plugin: PluginId;
		// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props
		component: Component<any>;
		// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props
		original: Component<any>;
		props: Record<string, unknown>;
	};

	const { plugin, component: Current, original, props }: Props = $props();
</script>

<PluginScope {plugin}>
	<Current {...props} Original={original} />
</PluginScope>
