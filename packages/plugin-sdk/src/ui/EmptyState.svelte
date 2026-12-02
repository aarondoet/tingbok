<!--
	What a list or page shows when there is nothing in it yet: a heading (`level`, default 2), an
	explanation (`children`) and an optional `action` (a link or button to create the first item).
	`icon` is decorative.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import Heading from "./Heading.svelte";
	import { cn } from "./utils.ts";

	type Props = {
		title: string;
		level?: 2 | 3 | 4 | 5 | 6;
		icon?: Snippet;
		action?: Snippet;
		class?: string;
		children?: Snippet;
	};
	const {
		title,
		level = 2,
		icon,
		action,
		class: className,
		children,
	}: Props = $props();
</script>

<div
	class={cn(
		"flex flex-col items-center gap-1 rounded border border-dashed border-border p-4 text-center text-sm text-muted",
		className,
	)}
>
	{#if icon}<span aria-hidden="true" class="text-muted [&_svg]:size-6">
			{@render icon()}
		</span>{/if}
	<Heading {level} class="text-base">{title}</Heading>
	{#if children}<div>{@render children()}</div>{/if}
	{#if action}<div class="mt-1">{@render action()}</div>{/if}
</div>
