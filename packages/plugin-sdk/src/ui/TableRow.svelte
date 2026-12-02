<!-- A row of a `Table`. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLAttributes<HTMLTableRowElement> & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<tr class={cn("border-b border-border", className as string)} {...rest}>
	{@render children()}
</tr>
