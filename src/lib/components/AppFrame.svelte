<!--
	The app's page frame: the app shell filled with the brand (a link to the start page), the main
	navigation and the footer (the running version, the language picker and the theme toggle). It
	also sets the document title, "<title> · <site name>". Every app page and every error page is
	rendered in it.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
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
		/** The current path, for marking the current navigation item. */
		pathname: string;
		/** The running app version. */
		version: string;
		languages: { locale: string; label: string }[];
		locale: string;
		children: Snippet;
	};
	const { title, pathname, version, languages, locale, children }: Props =
		$props();

	const brandLink =
		"flex min-h-control items-center rounded px-1 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 pointer-coarse:min-h-touch";
</script>

<svelte:head><title>{documentTitle(title)}</title></svelte:head>

{#snippet brand()}<a href={resolve("/(app)")} class={brandLink}>
		{SITE_NAME}
	</a>{/snippet}
{#snippet footer()}
	<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
		<span>{m.shell_version({ version })}</span>
		<LanguagePicker {languages} current={locale} />
		<ThemeToggle />
	</div>
{/snippet}

<AppShell {brand} nav={mainNav(pathname)} {footer}>
	{@render children()}
</AppShell>
