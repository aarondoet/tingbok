<!-- An item of a `Ul` or `Ol`. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLLiAttributes } from "svelte/elements";
	import { cn } from "./utils.ts";

	type Props = HTMLLiAttributes & { children: Snippet };
	const { class: className, children, ...rest }: Props = $props();
</script>

<li class={cn("ps-0.5", className as string)} {...rest}>
	{@render children()}
</li>
