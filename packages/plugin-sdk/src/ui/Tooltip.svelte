<!--
	A short text shown next to its trigger while it is hovered (after a short wait) or focused; it
	describes the trigger (`aria-describedby`). It stays while the pointer is over it and closes on
	Escape (WCAG 1.4.13). The `trigger` snippet spreads the given attributes onto the focusable
	element. Not for essential information: without JavaScript and on touch screens it is not shown.
-->
<script lang="ts">
	import { onDestroy, type Snippet } from "svelte";
	import { anchoredBelow } from "./styles.ts";

	type Props = {
		/** The tooltip text, from a message. */
		text: string;
		/** Waiting time before it shows on hover, in milliseconds. */
		delay?: number;
		trigger: Snippet<[{ "aria-describedby": string }]>;
	};
	const { text, delay = 400, trigger }: Props = $props();
	const id = $props.id();
	const anchor = `--tooltip-${id}`;
	let tip: HTMLElement;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function show() {
		clearTimeout(timer);
		if (!tip.matches(":popover-open")) tip.showPopover();
	}

	function hide() {
		clearTimeout(timer);
		if (tip.matches(":popover-open")) tip.hidePopover();
	}

	function onpointerenter(event: PointerEvent) {
		if (event.pointerType === "touch") return;
		clearTimeout(timer);
		timer = setTimeout(show, delay);
	}

	function onpointerleave(event: PointerEvent) {
		// Moving onto the tooltip keeps it open.
		if (tip.contains(event.relatedTarget as Node | null)) return;
		hide();
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key === "Escape") hide();
	}

	onDestroy(() => clearTimeout(timer));
</script>

<span
	class="inline-flex"
	style={`anchor-name: ${anchor};`}
	role="none"
	{onpointerenter}
	{onpointerleave}
	onfocusin={show}
	onfocusout={hide}
	{onkeydown}
>
	{@render trigger({ "aria-describedby": `${id}-tip` })}
</span>
<div
	bind:this={tip}
	id={`${id}-tip`}
	popover="manual"
	role="tooltip"
	class="max-w-xs rounded bg-fg px-1.5 py-0.5 text-xs text-surface shadow"
	style={anchoredBelow(anchor)}
	onpointerleave={hide}
>
	{text}
</div>
