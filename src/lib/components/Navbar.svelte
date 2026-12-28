<!--
	The main navigation: real links, the current one marked with `aria-current="page"`. In a row on
	wide screens, with an optional "More" menu at its end that holds the less used sections; `vertical`
	inside the small-screen menu (the caller then passes the menu's entries among the items).
-->
<script lang="ts">
	import { Dropdown, DropdownItem, Icon, cn } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { NavItem } from "./shell.ts";

	type Props = {
		items: readonly NavItem[];
		/** The "More" menu: its name, its entries, and whether one of them is the current page. */
		more?: { label: string; items: readonly NavItem[]; current: boolean };
		vertical?: boolean;
		class?: string;
	};
	const { items, more, vertical = false, class: className }: Props = $props();

	const link =
		"flex min-h-control items-center gap-1.5 rounded px-2.5 text-sm font-medium hover:bg-fg/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 pointer-coarse:min-h-touch";
	const current =
		"text-primary-700 underline underline-offset-4 dark:text-primary-400";
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -- items carry resolved URLs -->
<nav aria-label={m.shell_nav_main()} class={className}>
	<ul class={cn("flex gap-1", vertical ? "flex-col" : "items-center")}>
		<!-- Not by address: two plugins may link to the same page. -->
		{#each items as item, index (index)}
			<li>
				<a
					href={item.href}
					aria-current={item.current ? "page" : undefined}
					class={cn(link, item.current ? current : "text-fg")}
				>
					{#if item.icon}<Icon name={item.icon} />{/if}{item.label}
				</a>
			</li>
		{/each}
		{#if more}
			<li>
				<Dropdown label={more.label}>
					{#snippet trigger(attrs)}
						{const name = $derived(more.label)}
						<button
							type="button"
							class={cn(link, more.current ? current : "text-fg")}
							{...attrs}
						>
							{name}<svg
								aria-hidden="true"
								viewBox="0 0 16 16"
								class="size-3 fill-none stroke-current stroke-2"
							>
								<path d="M3.5 6 8 10.5 12.5 6" />
							</svg>
						</button>
					{/snippet}
					{#each more.items as item, index (index)}
						<DropdownItem
							href={item.href}
							aria-current={item.current ? "page" : undefined}
						>
							{item.label}
						</DropdownItem>
					{/each}
				</Dropdown>
			</li>
		{/if}
	</ul>
</nav>
<!-- eslint-enable svelte/no-navigation-without-resolve -->
