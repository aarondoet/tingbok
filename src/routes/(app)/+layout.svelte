<!-- The frame of every app page. A page sets its title through `title` in its load data. -->
<script lang="ts">
	import { page } from "$app/state";
	import AppFrame from "#lib/components/AppFrame.svelte";
	import type { LayoutProps } from "./$types";

	const { data, children }: LayoutProps = $props();
</script>

<AppFrame
	title={page.data.title?.()}
	pathname={page.url.pathname}
	search={page.url.search}
	user={data.user}
	version={data.version}
	languages={data.languages}
	locale={data.i18n.locale}
>
	{@render children()}
</AppFrame>
