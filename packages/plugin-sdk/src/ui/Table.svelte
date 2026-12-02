<!--
	A data table: `Table` with `TableCaption`, `TableHead`, `TableBody`, `TableRow`,
	`TableHeaderCell` and `TableCell`. Compact rows.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLTableAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLTableAttributes & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<table
	class={cn(
		"w-full border-collapse text-start text-sm text-fg",
		className as string,
	)}
	{...rest}
>
	{@render children()}
</table>
