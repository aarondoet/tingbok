<!-- A numbered list of `Li` items. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLOlAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLOlAttributes & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<ol
	class={cn("list-decimal ps-5 text-sm text-fg", className as string)}
	{...rest}
>
	{@render children()}
</ol>
