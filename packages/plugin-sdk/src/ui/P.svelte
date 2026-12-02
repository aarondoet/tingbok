<!-- A paragraph. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLAttributes<HTMLParagraphElement> & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<p class={cn("text-sm text-fg", className as string)} {...rest}>
	{@render children()}
</p>
