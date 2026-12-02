<!-- A bulleted list of `Li` items. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLAttributes<HTMLUListElement> & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<ul class={cn("list-disc ps-5 text-sm text-fg", className as string)} {...rest}>
	{@render children()}
</ul>
