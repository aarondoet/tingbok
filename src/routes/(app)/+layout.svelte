<!-- The frame of every app page. A page sets its title through `title` in its load data. -->
<script lang="ts">
	import { getContext } from "svelte";
	import { page } from "$app/state";
	import { RUNTIME_CONTEXT } from "@tingbok/plugin-sdk/client";
	import AppFrame from "#lib/components/AppFrame.svelte";
	import type { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
	import type { LayoutProps } from "./$types";

	const { data, children }: LayoutProps = $props();

	const runtime = getContext<ClientRuntime | undefined>(RUNTIME_CONTEXT);
	// A plugin's navigation entry shows while its condition holds.
	const pluginNav = $derived(
		runtime
			? runtime
					.navigation()
					.filter((entry) => entry.when?.() ?? true)
					.map((entry) => ({
						label: entry.label(),
						href: entry.href,
						icon: entry.icon,
					}))
			: [],
	);
</script>

<AppFrame
	{pluginNav}
	title={page.data.title?.()}
	siteName={data.siteName}
	pathname={page.url.pathname}
	search={page.url.search}
	user={data.user}
	adminSections={data.adminSections}
	version={data.version}
	languages={data.languages}
	locale={data.i18n.locale}
	docs={page.data.docs}
>
	{@render children()}
</AppFrame>
