<!--
	Renders a plugin's control of one field (`ctx.ui.editor.fieldWidget`) in that plugin's scope. When the control
	fails, now or later, it renders nothing and says so, and the form shows its own control instead.
-->
<script lang="ts">
	import type { Component } from "svelte";
	import type { FieldWidgetProps, PluginId } from "@tingbok/plugin-sdk";
	import PluginScope from "#lib/plugin-runtime/client/PluginScope.svelte";

	const {
		plugin,
		component: Control,
		props,
		onfail,
	}: {
		plugin: PluginId;
		component: Component<FieldWidgetProps>;
		props: FieldWidgetProps;
		onfail: (error: unknown) => void;
	} = $props();
</script>

<svelte:boundary onerror={onfail}>
	<PluginScope {plugin}>
		<Control {...props} />
	</PluginScope>
	{#snippet failed()}{/snippet}
</svelte:boundary>
