<!-- The header rows of a `Table`. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLAttributes<HTMLTableSectionElement> & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<thead class={cn("bg-gray-50 dark:bg-gray-800", className as string)} {...rest}>
	{@render children()}
</thead>
