<!--
	A checkbox with its label (`children`); the whole label is the click target. `indeterminate`
	shows the mixed state (e.g. "select all" with some rows selected). Several checkboxes with a
	common label and errors go in a `Field` with `group`.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLInputAttributes } from "svelte/elements";
	import { focusRing } from "./styles.ts";
	import { cn } from "./utils.ts";

	type Props = Omit<HTMLInputAttributes, "type" | "children"> & {
		children: Snippet;
	};
	let {
		checked = $bindable(false),
		indeterminate = $bindable(false),
		class: className,
		children,
		...rest
	}: Props = $props();
	const box = `size-4 shrink-0 cursor-[inherit] accent-primary-700 ${focusRing}`;
</script>

<label
	class={cn(
		"inline-flex min-h-control cursor-pointer items-center gap-1.5 text-sm text-fg has-disabled:cursor-not-allowed has-disabled:opacity-60 pointer-coarse:min-h-touch",
		className as string,
	)}
>
	<input
		type="checkbox"
		bind:checked
		bind:indeterminate
		class={box}
		{...rest}
	/>
	<span>{@render children()}</span>
</label>
