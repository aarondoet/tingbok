<!--
	A message box in the page: `info`, `success`, `warning` or `danger`, each with its own icon
	(the colour is never the only sign). Optional `title`. For a message that appears while the
	page is open, pass `role="alert"` (urgent) or `role="status"`.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";
	import Icon from "./Icon.svelte";
	import { tv, type VariantProps } from "./utils.ts";

	const alert = tv({
		base: "flex items-start gap-2 rounded border p-2 text-sm",
		variants: {
			kind: {
				info: "border-primary-300 bg-primary-50 text-primary-900 dark:border-primary-700 dark:bg-primary-900/40 dark:text-primary-100",
				success:
					"border-green-300 bg-green-50 text-green-900 dark:border-green-700 dark:bg-green-900/40 dark:text-green-100",
				warning:
					"border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-900/40 dark:text-amber-100",
				danger:
					"border-danger-300 bg-danger-50 text-danger-900 dark:border-danger-700 dark:bg-danger-900/40 dark:text-danger-100",
			},
		},
		defaultVariants: { kind: "info" },
	});

	type Props = HTMLAttributes<HTMLDivElement> &
		VariantProps<typeof alert> & { title?: string; children: Snippet };
	const {
		kind = "info",
		title,
		class: className,
		children,
		...rest
	}: Props = $props();
</script>

<div class={alert({ kind, class: className as string })} {...rest}>
	<Icon name={kind} class="mt-0.5" />
	<div class="flex flex-col gap-0.5">
		{#if title}<p class="font-semibold">{title}</p>{/if}
		<div>{@render children()}</div>
	</div>
</div>
