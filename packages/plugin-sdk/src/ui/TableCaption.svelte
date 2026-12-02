<!-- The caption of a `Table`: what the table shows. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLAttributes<HTMLElement> & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<caption
	class={cn("pb-1 text-start font-medium", className as string)}
	{...rest}
>
	{@render children()}
</caption>
