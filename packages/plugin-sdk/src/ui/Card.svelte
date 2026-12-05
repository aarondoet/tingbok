<!--
	A bordered box for one thing (a meeting type, a widget). With `title` it is a `<section>` named
	by its heading (`level`, default 2) and may show `actions` beside the title; `footer` sits
	below the content. Compact padding.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";
	import Heading from "./Heading.svelte";
	import { cn } from "./utils.ts";

	type Props = HTMLAttributes<HTMLElement> & {
		title?: string;
		level?: 2 | 3 | 4 | 5 | 6;
		actions?: Snippet;
		footer?: Snippet;
		children: Snippet;
	};
	const {
		title,
		level = 2,
		actions,
		footer,
		class: className,
		children,
		...rest
	}: Props = $props();
	const id = $props.id();
	const frame = $derived(
		cn(
			"flex flex-col gap-3 rounded border border-border bg-surface p-3 text-sm text-fg",
			className as string,
		),
	);
</script>

{#if title}
	<section aria-labelledby={`${id}-title`} class={frame} {...rest}>
		<header class="flex flex-wrap items-center justify-between gap-1">
			<Heading {level} id={`${id}-title`} class="text-base">{title}</Heading>
			{#if actions}<div class="flex gap-1">{@render actions()}</div>{/if}
		</header>
		<div>{@render children()}</div>
		{#if footer}<footer
				class="flex flex-wrap items-center gap-1 border-t border-border pt-2"
			>
				{@render footer()}
			</footer>{/if}
	</section>
{:else}
	<div class={frame} {...rest}>
		<div>{@render children()}</div>
		{#if footer}<footer
				class="flex flex-wrap items-center gap-1 border-t border-border pt-2"
			>
				{@render footer()}
			</footer>{/if}
	</div>
{/if}
