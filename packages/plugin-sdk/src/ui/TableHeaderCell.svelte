<!-- A header cell. `scope` defaults to `col`; use `row` for row headers. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLThAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLThAttributes & { children: Snippet };
	const {
		scope = "col",
		class: className,
		children,
		...rest
	}: Props = $props();
</script>

<th
	{scope}
	class={cn("px-2.5 py-1.5 text-start font-semibold", className as string)}
	{...rest}
>
	{@render children()}
</th>
