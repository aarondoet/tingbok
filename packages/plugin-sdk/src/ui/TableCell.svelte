<!-- A data cell. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLTdAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLTdAttributes & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<td class={cn("px-2.5 py-1.5", className as string)} {...rest}>
	{@render children()}
</td>
