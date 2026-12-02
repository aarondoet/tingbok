<!-- A disclosure: the `summary` is always shown, the content when opened. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLDetailsAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLDetailsAttributes & { summary: Snippet; children: Snippet };
	const { summary, class: className, children, ...rest }: Props = $props();
</script>

<details class={cn("text-sm text-fg", className as string)} {...rest}>
	<summary
		class="min-h-control cursor-pointer rounded-sm py-0.5 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 pointer-coarse:min-h-touch pointer-coarse:py-3"
	>
		{@render summary()}
	</summary>
	<div class="ps-4 pt-1">{@render children()}</div>
</details>
