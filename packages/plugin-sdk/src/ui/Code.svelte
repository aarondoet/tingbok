<!-- Inline code. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLAttributes<HTMLElement> & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<code
	class={cn(
		"rounded-sm bg-gray-100 px-1 font-mono text-[0.875em] text-fg dark:bg-gray-800",
		className as string,
	)}
	{...rest}
>
	{@render children()}
</code>
