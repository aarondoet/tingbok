<!--
	A plugin's button in the visual editor's toolbar (`Tool` of the `editor.toolbar.*` slots). It looks like the
	other tools and shares their roving tab stop.
-->
<script lang="ts">
	import { getContext, onDestroy } from "svelte";
	import type { EditorToolProps } from "@tingbok/plugin-sdk";
	import { type Roving, ROVING } from "./roving.ts";

	const {
		label,
		onclick,
		pressed,
		disabled = false,
	}: EditorToolProps = $props();
	const id = $props.id();
	const roving = getContext<Roving>(ROVING);
	onDestroy(() => roving.removed(id));
</script>

<!-- A disabled tool keeps its place in the arrow-key order, as the editor's own do. -->
<button
	type="button"
	class="visual-tool"
	data-tool
	tabindex={roving.tabindex(id)}
	aria-pressed={pressed}
	aria-disabled={disabled ? "true" : undefined}
	onfocus={() => roving.focused(id)}
	onkeydown={roving.onkeydown}
	onclick={() => {
		if (!disabled) onclick();
	}}
>
	{label}
</button>
