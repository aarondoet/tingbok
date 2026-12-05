<!--
	A non-modal layer next to its trigger, for extra content or a small form. The `trigger` snippet
	spreads the given attributes onto a button (`Button`, `IconButton`), which then opens and closes
	it; this works without JavaScript (the `popover` attribute). It closes on Escape and on a click
	outside, and the focus returns to the button. `label` names the layer.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import type { PopoverTrigger } from "./popover.ts";
	import { anchoredBelow, layerFrame } from "./styles.ts";
	import { cn } from "./utils.ts";

	type Props = {
		/** The layer's accessible name, from a message. */
		label: string;
		trigger: Snippet<[PopoverTrigger]>;
		class?: string;
		children: Snippet;
	};
	const { label, trigger, class: className, children }: Props = $props();
	const id = $props.id();
	const anchor = `--popover-${id}`;
</script>

{@render trigger({
	popovertarget: `${id}-layer`,
	style: `anchor-name: ${anchor};`,
	"aria-haspopup": "dialog",
})}
<div
	id={`${id}-layer`}
	popover="auto"
	role="dialog"
	aria-label={label}
	class={cn(`${layerFrame} max-w-sm p-3`, className)}
	style={anchoredBelow(anchor)}
>
	{@render children()}
</div>
