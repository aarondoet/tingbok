<!--
	A small label for a state or a count ("Draft", "3 todos"). The text carries the meaning; the
	colour only supports it. Optional `icon` snippet before the text.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";
	import { tv, type VariantProps } from "./utils.ts";

	const badge = tv({
		base: "inline-flex items-center gap-0.5 rounded px-1 text-xs font-medium [&_svg]:size-3",
		variants: {
			color: {
				neutral: "bg-fg/10 text-fg",
				primary:
					"bg-primary-100 text-primary-800 dark:bg-primary-900 dark:text-primary-200",
				success:
					"bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
				warning:
					"bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200",
				danger:
					"bg-danger-100 text-danger-800 dark:bg-danger-900 dark:text-danger-200",
			},
		},
		defaultVariants: { color: "neutral" },
	});

	type Props = HTMLAttributes<HTMLSpanElement> &
		VariantProps<typeof badge> & { icon?: Snippet; children: Snippet };
	const { color, icon, class: className, children, ...rest }: Props = $props();
</script>

<span class={badge({ color, class: className as string })} {...rest}>
	{@render icon?.()}{@render children()}
</span>
