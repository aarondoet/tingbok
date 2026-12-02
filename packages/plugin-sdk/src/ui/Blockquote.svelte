<!-- A quotation set off from the text. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLBlockquoteAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLBlockquoteAttributes & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<blockquote
	class={cn(
		"border-s-4 border-border ps-3 text-sm text-muted italic",
		className as string,
	)}
	{...rest}
>
	{@render children()}
</blockquote>
