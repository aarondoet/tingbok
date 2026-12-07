<!--
	Marks the plugin whose component renders inside: `usePlugin` and `usePluginVersion` read it, so a
	component's default version range is the one its plugin declares.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import { setContext } from "svelte";
	import type { PluginId } from "@tingbok/plugin-sdk";
	import { SCOPE_CONTEXT } from "@tingbok/plugin-sdk/client";

	const { plugin, children }: { plugin: PluginId; children: Snippet } =
		$props();

	setContext(SCOPE_CONTEXT, plugin);
</script>

{@render children()}
