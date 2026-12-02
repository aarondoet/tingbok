<!--
	The main navigation: real links, the current one marked with `aria-current="page"`. In a row on
	wide screens, `vertical` inside the small-screen menu.
-->
<script lang="ts">
	import { cn } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import type { NavItem } from "./shell.ts";

	type Props = {
		items: readonly NavItem[];
		vertical?: boolean;
		class?: string;
	};
	const { items, vertical = false, class: className }: Props = $props();
	const link =
		"flex min-h-control items-center rounded px-2 text-sm font-medium hover:bg-fg/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 pointer-coarse:min-h-touch";
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -- items carry resolved URLs -->
<nav aria-label={m.shell_nav_main()} class={className}>
	<ul class={cn("flex gap-0.5", vertical ? "flex-col" : "items-center")}>
		{#each items as item (item.href)}
			<li>
				<a
					href={item.href}
					aria-current={item.current ? "page" : undefined}
					class={cn(
						link,
						item.current
							? "text-primary-700 underline underline-offset-4 dark:text-primary-400"
							: "text-fg",
					)}
				>
					{item.label}
				</a>
			</li>
		{/each}
	</ul>
</nav>
<!-- eslint-enable svelte/no-navigation-without-resolve -->
