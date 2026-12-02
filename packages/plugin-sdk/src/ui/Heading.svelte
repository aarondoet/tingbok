<!-- A heading, h1–h6 by `level`. Headings add no margins: the layout spaces them. -->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";
	import { tv } from "./utils.ts";

	const heading = tv({
		base: "font-semibold text-fg",
		variants: {
			level: {
				1: "text-2xl",
				2: "text-xl",
				3: "text-lg",
				4: "text-base",
				5: "text-sm",
				6: "text-xs tracking-wide uppercase",
			},
		},
	});

	type Props = HTMLAttributes<HTMLHeadingElement> & {
		level: 1 | 2 | 3 | 4 | 5 | 6;
		children: Snippet;
	};
	const { level, class: className, children, ...rest }: Props = $props();
</script>

<svelte:element
	this={`h${level}`}
	class={heading({ level, class: className as string })}
	{...rest}
>
	{@render children()}
</svelte:element>
