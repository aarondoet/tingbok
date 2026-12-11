<!--
	Test-only: the source editor on one protocol's room, `?protocol=<id>&name=<user>`. The end-to-end
	tests open it on two instances to see the co-editing converge. Marker: tingbok-test-route.
-->
<script lang="ts">
	import { onMount } from "svelte";
	import { page } from "$app/state";
	import type { Awareness } from "@y/protocols/awareness";
	import type * as Y from "@y/y";
	import SourceEditor from "#lib/editor/source/SourceEditor.svelte";
	import { m } from "#lib/i18n/generated/messages.js";
	import { openTestRoom, testRegistry } from "./room.ts";
	import type { PageData } from "./$types";

	let { data }: { data: PageData } = $props();

	const registry = testRegistry();
	const lint = $derived({
		registry,
		context: {
			locale: data.locale,
			timeZone: data.timeZone,
			directory: [],
			attendees: [],
			earlierOccurrences: [],
			attachments: [],
		},
	});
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
	<title>{m.source_editor_label()}</title>
</svelte:head>

<main>
	<h1>{m.source_editor_label()}</h1>
	<noscript>
		<p>{m.source_editor_noscript()}</p>
	</noscript>
	{#if ytext !== undefined && awareness !== undefined}
		<SourceEditor {ytext} {awareness} {registry} {lint} {user} />
	{/if}
</main>
