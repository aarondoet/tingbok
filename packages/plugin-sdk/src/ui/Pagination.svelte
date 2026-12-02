<!--
	Links between the pages of a long list: Previous, the first page, a window around the current
	page, the last page and Next (gaps stand for the pages left out). Every page is a real link from
	`href(page)`, so paging works without JavaScript; at the ends Previous and Next are shown but
	disabled. `page` counts from 1. `label` replaces the default name where a page has more than one.
-->
<script lang="ts">
	import label from "virtual:i18n/m/ui_pagination";
	import nextLabel from "virtual:i18n/m/ui_pagination_next";
	import pageLabel from "virtual:i18n/m/ui_pagination_page";
	import previousLabel from "virtual:i18n/m/ui_pagination_previous";
	import Icon from "./Icon.svelte";
	import { pageItems } from "./pagination.ts";
	import { focusRing } from "./styles.ts";
	import { cn } from "./utils.ts";

	type Props = {
		/** The current page, from 1. */
		page: number;
		/** The number of pages. */
		pages: number;
		/** The resolved URL of a page. */
		href: (page: number) => string;
		/** The navigation's name, from a message; defaults to "Pagination". */
		label?: string;
		class?: string;
	};
	const { page, pages, href, label: name, class: className }: Props = $props();
	const items = $derived(pageItems(page, pages));
	const item = `inline-flex min-h-control min-w-control items-center justify-center gap-0.5 rounded px-1.5 text-sm pointer-coarse:min-h-touch pointer-coarse:min-w-touch pointer-coarse:px-2`;
	const link = `${item} text-fg hover:bg-fg/10 ${focusRing}`;
	const current = `${item} bg-primary-700 font-semibold text-white hover:bg-primary-800 ${focusRing}`;
	const disabled = `${item} cursor-not-allowed text-muted opacity-60`;
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -- `href` returns resolved URLs -->
<nav aria-label={name ?? label()} class={cn("text-sm", className)}>
	<ul class="flex flex-wrap items-center gap-0.5">
		<li>
			{#if page > 1}
				<a href={href(page - 1)} rel="prev" class={link}>
					<Icon name="chevronLeft" class="rtl:-scale-x-100" />
					<span>{previousLabel()}</span>
				</a>
			{:else}
				<span aria-disabled="true" class={disabled}>
					<Icon name="chevronLeft" class="rtl:-scale-x-100" />
					<span>{previousLabel()}</span>
				</span>
			{/if}
		</li>
		{#each items as entry, index (`${entry}-${index}`)}
			<li>
				{#if entry === "gap"}
					<span
						aria-hidden="true"
						class="inline-flex min-w-control justify-center text-muted after:content-['…']"
					></span>
				{:else}
					<a
						href={href(entry)}
						aria-label={pageLabel({ page: entry })}
						aria-current={entry === page ? "page" : undefined}
						class={entry === page ? current : link}
					>
						{entry}
					</a>
				{/if}
			</li>
		{/each}
		<li>
			{#if page < pages}
				<a href={href(page + 1)} rel="next" class={link}>
					<span>{nextLabel()}</span>
					<Icon name="chevronRight" class="rtl:-scale-x-100" />
				</a>
			{:else}
				<span aria-disabled="true" class={disabled}>
					<span>{nextLabel()}</span>
					<Icon name="chevronRight" class="rtl:-scale-x-100" />
				</span>
			{/if}
		</li>
	</ul>
</nav>
<!-- eslint-enable svelte/no-navigation-without-resolve -->
