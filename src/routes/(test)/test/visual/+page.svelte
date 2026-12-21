<!--
	Test-only: the visual editor on one protocol's room, `?protocol=<id>&name=<user>`. The end-to-end
	tests open it on two instances (one with the source editor) to see the co-editing converge. Marker:
	tingbok-test-route.
-->
<script lang="ts">
	import { onMount } from "svelte";
	import { page } from "$app/state";
	import type { Awareness } from "@y/protocols/awareness";
	import type * as Y from "@y/y";
	import VisualEditor from "#lib/editor/visual/VisualEditor.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import { openTestRoom, testRegistry } from "../editor/room.ts";
	import type { PageData } from "./$types";

	let { data }: { data: PageData } = $props();

	const registry = testRegistry();
	const user = {
		name: page.url.searchParams.get("name") ?? "Tester",
		color: "#2563eb",
	};

	let ytext = $state.raw<Y.Node | undefined>();
	let awareness = $state.raw<Awareness | undefined>();

	onMount(() => {
		const room = openTestRoom(page.url.searchParams.get("protocol") ?? "");
		if (room === undefined) return;
		ytext = room.ytext;
		awareness = room.awareness;
		return () => room.close();
	});
</script>

<svelte:head>
	<title>{m.visual_editor_label()}</title>
</svelte:head>

<main>
	<h1>{m.visual_editor_label()}</h1>
	<noscript>
		<p>{m.visual_editor_noscript()}</p>
	</noscript>
	{#if ytext !== undefined && awareness !== undefined}
		<VisualEditor
			{ytext}
			{awareness}
			{registry}
			{user}
			locale={data.locale}
			timeZone={data.timeZone}
			tags={(page.url.searchParams.get("tags") ?? "")
				.split(",")
				.filter(Boolean)}
		/>
	{/if}
</main>
