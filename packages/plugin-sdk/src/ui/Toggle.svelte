<!--
	An on/off switch with its label (`children`): a checkbox with the `switch` role, so it is sent
	with forms like a checkbox. The knob's position shows the state, not only the colour.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLInputAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = Omit<HTMLInputAttributes, "type" | "role" | "children"> & {
		children: Snippet;
	};
	let {
		checked = $bindable(false),
		class: className,
		children,
		...rest
	}: Props = $props();
</script>

<label
	class={cn(
		"inline-flex min-h-control cursor-pointer items-center gap-1.5 text-sm text-fg has-disabled:cursor-not-allowed has-disabled:opacity-60 pointer-coarse:min-h-touch",
		className as string,
	)}
>
	<span class="relative inline-flex h-4 w-7 shrink-0">
		<input
			type="checkbox"
			role="switch"
			bind:checked
			class="peer absolute inset-0 m-0 cursor-[inherit] appearance-none rounded-full border border-control bg-surface checked:border-primary-700 checked:bg-primary-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
			{...rest}
		/>
		<span
			aria-hidden="true"
			class="pointer-events-none absolute start-0.5 top-0.5 size-3 rounded-full bg-control peer-checked:translate-x-3 peer-checked:bg-white motion-safe:transition-transform rtl:peer-checked:-translate-x-3"
		></span>
	</span>
	<span>{@render children()}</span>
</label>
