<!-- Test helper: an override that decorates the component it replaces (its `Original`). -->
<script lang="ts">
	import type { Component } from "svelte";

	const {
		text = "",
		Original,
	}: {
		text?: string;
		// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props
		Original?: Component<any>;
	} = $props();
</script>

<p class="wrap">
	{#if Original}<Original {text} />{/if}
</p>
