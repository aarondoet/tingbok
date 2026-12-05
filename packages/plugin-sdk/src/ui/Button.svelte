<!--
	A button. `color`: `primary` for the main action, `secondary` for the others, `danger` for
	destructive ones. The type stays the HTML default (`submit` inside a form); pass
	`type="button"` for buttons that only run script.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLButtonAttributes } from "svelte/elements";
	import { focusRing } from "./styles.ts";
	import { tv, type VariantProps } from "./utils.ts";

	const button = tv({
		base: `inline-flex min-h-control min-w-control items-center justify-center gap-1.5 rounded px-2.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60 pointer-coarse:min-h-touch pointer-coarse:min-w-touch pointer-coarse:px-3 ${focusRing}`,
		variants: {
			color: {
				primary:
					"bg-primary-700 text-white hover:bg-primary-800 enabled:active:bg-primary-900",
				secondary:
					"border border-control bg-surface text-fg hover:bg-fg/5 enabled:active:bg-fg/10",
				danger:
					"bg-danger-700 text-white hover:bg-danger-800 enabled:active:bg-danger-900",
			},
		},
		defaultVariants: { color: "primary" },
	});

	type Props = HTMLButtonAttributes &
		VariantProps<typeof button> & { children: Snippet };
	const { color, class: className, children, ...rest }: Props = $props();
</script>

<button class={button({ color, class: className as string })} {...rest}>
	{@render children()}
</button>
