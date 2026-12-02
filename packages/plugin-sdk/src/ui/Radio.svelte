<!--
	A radio button with its label (`children`). Radios of one choice share a `name` and sit in a
	`Field` with `group`; `bind:group` binds the chosen value.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLInputAttributes } from "svelte/elements";
	import { focusRing } from "./styles.ts";
	import { cn } from "./utils.ts";

	type Props = Omit<HTMLInputAttributes, "type" | "children"> & {
		/** The value sent when chosen; required with `group`. */
		value?: string;
		/** The chosen value of the whole group. */
		group?: string | undefined;
		children: Snippet;
	};
	let {
		group = $bindable(),
		value,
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
	<input type="radio" bind:group {value} class={box} {...rest} />
	<span>{@render children()}</span>
</label>
