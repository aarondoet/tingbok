<!--
	Test-only: a page that needs JavaScript, in the app's frame. Without JavaScript it shows the
	notice with a link to the "read-only view" (here the start page); with JavaScript, a counter.
-->
<script lang="ts">
	import { Button, Heading, NoScriptNotice } from "@tingbok/plugin-sdk/ui";
	import { resolve } from "$app/paths";
	import AppFrame from "#lib/components/AppFrame.svelte";
	import type { PageProps } from "./$types";

	const { data }: PageProps = $props();
	// Test-only texts, never shown to users.
	const text = { title: "Needs JavaScript", count: "Count" };
	let count = $state(0);

	function increment() {
		count += 1;
	}
</script>

<AppFrame
	title={text.title}
	pathname="/test/needs-js"
	user={data.user}
	version={data.version}
	languages={data.languages}
	locale={data.i18n.locale}
>
	<div class="flex flex-col gap-2">
		<Heading level={1}>{text.title}</Heading>
		<NoScriptNotice href={resolve("/(app)")} />
		<Button onclick={increment}>{text.count}: {count}</Button>
	</div>
</AppFrame>
