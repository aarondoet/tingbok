<!--
	A button showing only an icon. `label` is required: it is the button's accessible name (and its
	tooltip text where a `Tooltip` wraps it). The icon is decorative.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLButtonAttributes } from "svelte/elements";
	import { focusRing } from "./styles.ts";
	import { cn } from "./utils.ts";

	type Props = Omit<HTMLButtonAttributes, "aria-label" | "children"> & {
		/** The accessible name, from a message. */
		label: string;
		icon: Snippet;
	};
	const { label, icon, class: className, ...rest }: Props = $props();
</script>

<button
	type="button"
	aria-label={label}
	class={cn(
		`inline-flex size-control shrink-0 items-center justify-center rounded text-muted hover:bg-fg/10 hover:text-fg disabled:cursor-not-allowed disabled:opacity-60 pointer-coarse:size-touch [&_svg]:size-4 ${focusRing}`,
		className as string,
	)}
	{...rest}
>
	<span aria-hidden="true" class="contents">{@render icon()}</span>
</button>
