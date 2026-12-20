<!--
	The page frame: a header with the brand, the main navigation and the user area; an optional
	sidebar; the main content; an optional footer. On wide screens (`md` and up) the navigation
	runs across the header (its "More" menu at the end) and the sidebar is a column beside the
	content. The user area is a menu there. On small screens the navigation, the sidebar and the user
	area collapse into a "Menu" disclosure (`<details>`), which opens without JavaScript; with
	JavaScript it also closes on Escape, on a click outside it and when a link in it is followed. The
	main content is `<main id="main">`, the target of the skip link that comes first on the page and
	shows, above the header, while it has the focus. Its content is at most 72rem wide and centred,
	with side margins from the `sm` breakpoint.
	The user snippet renders twice, once for each screen size (`mode` says which), and the sidebar's
	links twice as well, so neither may contain fixed ids.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import { cn } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import Navbar from "./Navbar.svelte";
	import type { SidebarArea } from "./nav.ts";
	import type { NavItem, UserMode } from "./shell.ts";
	import Sidebar from "./Sidebar.svelte";

	type Props = {
		brand: Snippet;
		nav: readonly NavItem[];
		/** The "More" menu of the navbar: its name and entries. */
		more?: { label: string; items: readonly NavItem[]; current: boolean };
		user?: Snippet<[UserMode]>;
		/** The search field of the navigation (the `nav.main` slot): shown in the bar on wide screens only, since a second copy in the menu would duplicate the search landmark; the menu's "Search" entry leads to the search page. */
		search?: Snippet;
		sidebar?: SidebarArea;
		/** Further content below the sidebar's links. */
		sidebarEnd?: Snippet;
		footer?: Snippet;
		children: Snippet;
	};
	const {
		brand,
		nav,
		more,
		user,
		search,
		sidebar,
		sidebarEnd,
		footer,
		children,
	}: Props = $props();

	let open = $state(false);
	let menu: HTMLDetailsElement;
	let summary: HTMLElement;

	function onoutsideclick(event: MouseEvent) {
		if (open && !menu.contains(event.target as Node)) open = false;
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== "Escape" || !open) return;
		open = false;
		summary.focus();
	}

	function onclick(event: MouseEvent) {
		if ((event.target as Element).closest("a")) open = false;
	}

	const focusRing =
		"focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600";
	const skipLink = `sr-only min-h-control items-center rounded border-border bg-surface text-sm font-medium text-primary-700 shadow-md focus:not-sr-only focus:m-1 focus:inline-flex focus:self-start focus:border focus:px-2 dark:text-primary-400 pointer-coarse:min-h-touch ${focusRing}`;
	const sidebarLink =
		"flex min-h-control items-center rounded px-2 hover:bg-fg/10 pointer-coarse:min-h-touch";
</script>

<svelte:document onclick={onoutsideclick} />

{#snippet links(entries: readonly NavItem[], label?: string)}
	<!-- eslint-disable svelte/no-navigation-without-resolve -- entries carry resolved URLs -->
	<ul aria-label={label} class="flex flex-col gap-1">
		{#each entries as entry (entry.href)}
			<li>
				<a
					href={entry.href}
					aria-current={entry.current ? "page" : undefined}
					class={cn(
						sidebarLink,
						entry.current
							? "font-semibold text-primary-700 underline underline-offset-4 dark:text-primary-400"
							: "text-fg",
					)}
				>
					{entry.label}
				</a>
			</li>
		{/each}
	</ul>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->
{/snippet}
{#snippet sidebarLinks(area: SidebarArea)}
	{@render links(area.entries)}
	{#each area.groups ?? [] as group (group.label)}
		<div class="flex flex-col gap-1">
			<p aria-hidden="true" class="px-2 text-xs font-semibold text-muted">
				{group.label}
			</p>
			{@render links(group.entries, group.label)}
		</div>
	{/each}
	{@render sidebarEnd?.()}
{/snippet}

<div class="flex min-h-dvh flex-col bg-surface text-fg">
	<a href="#main" class={skipLink}>{m.shell_skip_to_main()}</a>
	<header
		class="relative flex items-center gap-3 border-b border-border px-3 py-1.5 sm:px-4"
	>
		<div class="flex items-center">{@render brand()}</div>
		<Navbar items={nav} {more} class="hidden flex-1 md:block" />
		{#if search}<div class="hidden min-w-0 md:flex">
				{@render search()}
			</div>{/if}
		{#if user}<div class="ms-auto hidden items-center gap-1 md:flex">
				{@render user("bar")}
			</div>{/if}
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape and following a link close the menu; the summary and links keep their own keys) -->
		<details
			bind:this={menu}
			bind:open
			class="ms-auto md:hidden"
			{onkeydown}
			{onclick}
		>
			<summary
				bind:this={summary}
				class={`flex min-h-control list-none items-center gap-1 rounded px-2 text-sm font-medium hover:bg-fg/10 pointer-coarse:min-h-touch [&::-webkit-details-marker]:hidden ${focusRing}`}
			>
				<svg aria-hidden="true" viewBox="0 0 16 16" class="size-4 fill-current">
					<path d="M2 3.5h12V5H2zm0 3.75h12v1.5H2zM2 11h12v1.5H2z" />
				</svg>
				<span>{m.shell_menu()}</span>
			</summary>
			<div
				class="absolute inset-x-0 top-full z-10 flex flex-col gap-3 border-b border-border bg-surface p-3 shadow-md"
			>
				<Navbar items={more ? [...nav, ...more.items] : nav} vertical />
				{#if sidebar}<Sidebar label={sidebar.label}>
						{@render sidebarLinks(sidebar)}
					</Sidebar>{/if}
				{#if user}<div class="flex flex-wrap items-center gap-1">
						{@render user("menu")}
					</div>{/if}
			</div>
		</details>
	</header>
	<div class="flex flex-1">
		{#if sidebar}<Sidebar
				label={sidebar.label}
				class="hidden w-60 shrink-0 border-e border-border p-3 md:flex"
			>
				{@render sidebarLinks(sidebar)}
			</Sidebar>{/if}
		<main
			id="main"
			tabindex="-1"
			class="min-w-0 flex-1 px-3 py-3 outline-none sm:px-6 sm:py-4"
		>
			<div class="mx-auto w-full max-w-6xl">{@render children()}</div>
		</main>
	</div>
	{#if footer}<footer
			class="border-t border-border px-3 py-1.5 text-xs text-muted sm:px-4"
		>
			{@render footer()}
		</footer>{/if}
</div>
