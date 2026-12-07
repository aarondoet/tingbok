<!--
	The frame of public pages (`/p/…`): no app navigation and no sign-in requirement. It has a skip
	link, the `public.header` slot of plugins, and the main landmark; a sign-in link is shown to
	visitors who are not signed in.
-->
<script lang="ts">
	import type { Snippet } from "svelte";
	import { resolve } from "$app/paths";
	import { page } from "$app/state";
	import { m } from "#lib/i18n/generated/messages.js";
	import Slot from "#lib/plugin-runtime/client/Slot.svelte";
	import DocumentTitle from "#lib/components/DocumentTitle.svelte";

	const { children }: { children: Snippet } = $props();

	const loginPage = resolve("/(app)/login");
	const signInHref = $derived(
		`${loginPage}?${new URLSearchParams({ redirect: page.url.pathname })}`,
	);

	const linkClass =
		"flex min-h-control items-center rounded px-2 text-sm font-medium hover:bg-fg/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 pointer-coarse:min-h-touch";
</script>

<DocumentTitle data={page.data} />

<a
	href="#main"
	class="sr-only focus:not-sr-only focus:absolute focus:top-1 focus:left-1 focus:z-10 focus:rounded focus:bg-bg focus:px-2 focus:py-1"
>
	{m.shell_skip_to_main()}
</a>
<header class="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
	<Slot name="public.header" />
	{#if !page.data.user}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- built from resolve() above -->
		<a href={signInHref} class={linkClass}>{m.auth_sign_in()}</a>
	{/if}
</header>
<main id="main" tabindex="-1" class="mx-auto w-full max-w-5xl px-4 py-2">
	{@render children()}
</main>
