<!--
	A menu of actions or links (`DropdownItem`s) that opens from its trigger, as in the ARIA menu
	button pattern. The `trigger` snippet spreads the given attributes onto a button. Opening moves
	the focus to the first item; the arrow keys, Home and End move between items; Escape, Tab, a click
	outside or choosing an item closes it, and the focus returns to the button. Without JavaScript the
	button still opens it (the `popover` attribute) and its links and form buttons work.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import { menuItems, setMenu } from "./menu.ts";
	import type { PopoverTrigger } from "./popover.ts";
	import { anchoredBelow, layerFrame } from "./styles.ts";
	import { cn } from "./utils.ts";

	type Props = {
		/** The menu's accessible name, from a message. */
		label: string;
		trigger: Snippet<[PopoverTrigger]>;
		class?: string;
		children: Snippet;
	};
	const { label, trigger, class: className, children }: Props = $props();
	const id = $props.id();
	const anchor = `--menu-${id}`;
	let menu: HTMLElement;

	setMenu(() => menu.hidePopover());

	function ontoggle(event: ToggleEvent) {
		if (event.newState === "open") menuItems(menu)[0]?.focus();
	}

	function onkeydown(event: KeyboardEvent) {
		const items = menuItems(menu);
		const current = items.indexOf(document.activeElement as HTMLElement);
		const target = {
			ArrowDown: (current + 1) % items.length,
			ArrowUp: (current - 1 + items.length) % items.length,
			Home: 0,
			End: items.length - 1,
		}[event.key];
		if (target !== undefined) {
			event.preventDefault();
			items[target]?.focus();
		} else if (event.key === "Tab") {
			menu.hidePopover();
		}
	}
</script>

{@render trigger({
	popovertarget: `${id}-menu`,
	style: `anchor-name: ${anchor};`,
	"aria-haspopup": "menu",
})}
<div
	bind:this={menu}
	id={`${id}-menu`}
	popover="auto"
	role="menu"
	tabindex="-1"
	aria-label={label}
	class={cn(`${layerFrame} min-w-40`, className)}
	style={anchoredBelow(anchor)}
	{ontoggle}
	{onkeydown}
>
	{@render children()}
</div>
