<!--
	The app's page frame: the app shell filled with the brand (a link to the start page), the main
	navigation, the user area (who is signed in, a link to their sessions and a sign-out button, or
	a link to sign in) and the footer (the running version, the language picker and the theme
	toggle). It also sets the document title, "<title> · <site name>". Every app page and every error page is
	rendered in it.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import { Button } from "@tingbok/plugin-sdk/ui";
	import { resolve } from "$app/paths";
	import { m } from "#lib/i18n/generated/messages.js";
	import { documentTitle, SITE_NAME } from "#lib/site.ts";
	import AppShell from "./AppShell.svelte";
	import LanguagePicker from "./LanguagePicker.svelte";
	import { mainNav } from "./nav.ts";
	import ThemeToggle from "./ThemeToggle.svelte";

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
		pluginNav?: { label: string; href: string }[];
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
		children,
	}: Props = $props();

	const userLink =
		"flex min-h-control items-center rounded px-2 text-sm font-medium hover:bg-fg/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 pointer-coarse:min-h-touch";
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
{#snippet userArea()}
	{#if user}
		<span class="text-sm">{m.auth_signed_in_as({ name: user.name })}</span>
		<a href={resolve("/(app)/settings")} class={userLink}>
			{m.account_settings_link()}
		</a>
		<a href={resolve("/(app)/account/sessions")} class={userLink}>
			{m.account_sessions_link()}
		</a>
		<form method="post" action="/auth/sign-out">
			<Button color="secondary">{m.auth_sign_out()}</Button>
		</form>
	{:else if pathname !== loginPage}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- built from resolve() above -->
		<a href={signInHref} class={userLink}>{m.auth_sign_in()}</a>
	{/if}
{/snippet}
{#snippet footer()}
	<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
		<span>{m.shell_version({ version })}</span>
		<LanguagePicker {languages} current={locale} />
		<ThemeToggle />
	</div>
{/snippet}

<AppShell {brand} nav={mainNav(pathname, pluginNav)} user={userArea} {footer}>
	{@render children()}
</AppShell>
