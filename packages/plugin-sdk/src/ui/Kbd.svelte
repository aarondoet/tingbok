<!-- A key or key combination to press. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLAttributes<HTMLElement> & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<kbd
	class={cn(
		"rounded-sm border border-border bg-gray-50 px-1 font-mono text-xs text-fg dark:bg-gray-800",
		className as string,
	)}
	{...rest}
>
	{@render children()}
</kbd>
