<!--
	Where the current page sits: a list of links ending with the current page, which is not a link
	and carries `aria-current="page"`. Callers pass resolved URLs. Long trails wrap.
-->
<script lang="ts">
	import label from "virtual:i18n/m/ui_breadcrumb";
	import Icon from "./Icon.svelte";
	import type { BreadcrumbItem } from "./layout.ts";
	import { focusRing } from "./styles.ts";
	import { cn } from "./utils.ts";

	type Props = {
		/** The pages above the current one, outermost first. */
		items: readonly BreadcrumbItem[];
		/** The current page's name. */
		current: string;
		class?: string;
	};
	const { items, current, class: className }: Props = $props();
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -- callers pass resolved URLs -->
<nav aria-label={label()} class={cn("text-sm", className)}>
	<ol class="flex flex-wrap items-center">
		{#each items as item (item.href)}
			<li class="inline-flex items-center">
				<a
					href={item.href}
					class={`inline-flex min-h-control items-center rounded-sm text-primary-700 underline underline-offset-2 hover:text-primary-800 dark:text-primary-400 dark:hover:text-primary-300 pointer-coarse:min-h-touch ${focusRing}`}
				>
					{item.label}
				</a>
				<Icon name="chevronRight" class="mx-0.5 text-muted rtl:-scale-x-100" />
			</li>
		{/each}
		<li class="inline-flex items-center">
			<span aria-current="page" class="text-fg">{current}</span>
		</li>
	</ol>
</nav>
<!-- eslint-enable svelte/no-navigation-without-resolve -->
