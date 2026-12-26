<!--
	The app's page frame: the app shell filled with the brand (a link to the start page), the main
	navigation with its "More" menu, the user area (a menu with settings, administration and sign-out
	for a signed-in user, a link to sign in otherwise) and the footer (the running version, the
	language picker and the theme toggle). The sidebar follows the page's area: the settings, or the
	administration sections the user may open; on a documentation page it lists the documentation. It also sets the document title, "<title> · <site
	name>". Every app page and every error page is rendered in it.
-->
<script lang="ts">
	import { Button, Dropdown, DropdownItem } from "@tingbok/plugin-sdk/ui";
	import type { Snippet } from "svelte";
	import type { UserMenuItem } from "@tingbok/plugin-sdk";
	import { resolve } from "$app/paths";
	import type { AdminSectionId } from "#lib/admin-sections.ts";
	import type { DocsGroup } from "#lib/docs/library.ts";
	import { m } from "#lib/i18n/generated/messages.js";
	import Slot from "#lib/plugin-runtime/client/Slot.svelte";
	import { documentTitle, SITE_NAME } from "#lib/site.ts";
	import AppShell from "./AppShell.svelte";
	import LanguagePicker from "./LanguagePicker.svelte";
	import {
		adminNav,
		docsSidebar,
		mainNav,
		moreNav,
		sidebarFor,
	} from "./nav.ts";
	import UserMenuLink from "./UserMenuLink.svelte";
	import ThemeToggle from "./ThemeToggle.svelte";
	import type { UserMode } from "./shell.ts";

	type Props = {
		/** The page's own title, without the site name. */
		title?: string;
		/** The site name (the `seo` instance setting); the default one while unknown. */
		siteName?: string;
		/** The current path, for marking the current navigation item. */
		pathname: string;
		/** The current query string (with its `?`), to return to after signing in. */
		search?: string;
		/** The signed-in user, or null. */
		user: { name: string } | null;
		/** The running app version. */
		version: string;
		languages: { locale: string; label: string }[];
		locale: string;
		/** The navigation entries of enabled plugins, shown after the core entries. */
		pluginNav?: { label: string; href: string; icon?: string }[];
		/** The administration sections the user may open (none for a visitor). */
		adminSections?: readonly AdminSectionId[];
		/** The pages of the documentation, on a documentation page: they fill the sidebar. */
		docs?: readonly DocsGroup[];
		children: Snippet;
	};
	const {
		title,
		siteName = SITE_NAME,
		pathname,
		search = "",
		user,
		version,
		languages,
		locale,
		pluginNav = [],
		adminSections = [],
		docs,
		children,
	}: Props = $props();

	const signedIn = $derived(user !== null);
	const nav = $derived(mainNav(pathname, { pluginItems: pluginNav, signedIn }));
	const more = $derived(moreNav(pathname, signedIn));
	const sidebar = $derived(
		docs
			? docsSidebar(docs, pathname)
			: sidebarFor(pathname, { adminSections, signedIn }),
	);
	// The user menu's administration link opens the first section the user may open.
	const firstAdmin = $derived(adminNav(adminSections, pathname)[0]);

	const userLink =
		"flex min-h-control items-center rounded px-2 text-sm font-medium hover:bg-fg/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 pointer-coarse:min-h-touch";
	const userButton = `${userLink} gap-1`;
	const loginPage = resolve("/(app)/login");
	const here = $derived(`${pathname}${search}`);
	const signInHref = $derived(
		here === "/"
			? loginPage
			: `${loginPage}?${new URLSearchParams({ redirect: here })}`,
	);

	const brandLink =
		"flex min-h-control items-center rounded px-1 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 pointer-coarse:min-h-touch";
</script>

<svelte:head><title>{documentTitle(title, siteName)}</title></svelte:head>

{#snippet brand()}<a href={resolve("/(app)")} class={brandLink}>
		{siteName}
	</a>{/snippet}
{#snippet userArea(mode: UserMode)}
	{#if user}
		<!-- The sign-out form wraps the menu or the links, so their button submits it without JavaScript. -->
		<form method="post" action="/auth/sign-out" class="contents">
			{#if mode === "bar"}
				<Dropdown label={m.shell_user_menu()}>
					{#snippet trigger(attrs)}
						<button type="button" {...attrs} class={userButton}>
							{user.name}<svg
								aria-hidden="true"
								viewBox="0 0 16 16"
								class="size-3 fill-none stroke-current stroke-2"
							>
								<path d="M3.5 6 8 10.5 12.5 6" />
							</svg>
						</button>
					{/snippet}
					<DropdownItem href={resolve("/(app)/settings")}>
						{m.account_settings_link()}
					</DropdownItem>
					{#if firstAdmin}
						<DropdownItem href={firstAdmin.href}>
							{m.shell_administration()}
						</DropdownItem>
					{/if}
					<Slot
						name="nav.user"
						props={{ Item: DropdownItem as unknown as UserMenuItem }}
					/>
					<DropdownItem type="submit">{m.auth_sign_out()}</DropdownItem>
				</Dropdown>
			{:else}
				<span class="text-sm">{m.auth_signed_in_as({ name: user.name })}</span>
				<a href={resolve("/(app)/settings")} class={userLink}>
					{m.account_settings_link()}
				</a>
				{#if firstAdmin}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- built from resolve() in nav.ts -->
					<a href={firstAdmin.href} class={userLink}>
						{m.shell_administration()}
					</a>
				{/if}
				<Slot name="nav.user" props={{ Item: UserMenuLink }} />
				<Button color="secondary">{m.auth_sign_out()}</Button>
			{/if}
		</form>
	{:else if pathname !== loginPage}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- built from resolve() above -->
		<a href={signInHref} class={userLink}>{m.auth_sign_in()}</a>
	{/if}
{/snippet}
{#snippet navSearch()}<Slot name="nav.main" />{/snippet}
{#snippet sidebarEnd()}<Slot name="docs.sidebar" />{/snippet}
{#snippet footer()}
	<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
		<span>{m.shell_version({ version })}</span>
		<a
			href={resolve("/(app)/docs")}
			class="flex min-h-6 items-center rounded underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 pointer-coarse:min-h-touch"
		>
			{m.docs_title()}
		</a>
		<LanguagePicker {languages} current={locale} />
		<ThemeToggle />
	</div>
{/snippet}

<AppShell
	{brand}
	{nav}
	more={more.length > 0
		? {
				label: m.shell_more(),
				items: more,
				current: more.some((item) => item.current),
			}
		: undefined}
	user={userArea}
	search={signedIn ? navSearch : undefined}
	{sidebar}
	sidebarEnd={docs ? sidebarEnd : undefined}
	{footer}
>
	{@render children()}
</AppShell>
