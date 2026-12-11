<!--
	Test-only: the visual editor and the source editor of one protocol on one page, sharing one fold state
	(SPEC §7.7), as the protocol page shows them. `?protocol=<id>&name=<user>`. The end-to-end tests collapse
	a section in one pane and see it in the other. Marker: tingbok-test-route.
-->
<script lang="ts">
	import { onMount } from "svelte";
	import { page } from "$app/state";
	import type { Awareness } from "@y/protocols/awareness";
	import type * as Y from "@y/y";
	import { createFoldStore, type FoldStore } from "#lib/editor/fold.svelte.ts";
	import SourceEditor from "#lib/editor/source/SourceEditor.svelte";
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

	let ytext = $state.raw<Y.Node | undefined>();
	let awareness = $state.raw<Awareness | undefined>();
	let folds = $state.raw<FoldStore | undefined>();

	onMount(() => {
		const room = openTestRoom(page.url.searchParams.get("protocol") ?? "");
		if (room === undefined) return;
		ytext = room.ytext;
		awareness = room.awareness;
		folds = createFoldStore(room.ytext, registry);
		return () => {
			folds?.destroy();
			room.close();
		};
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
	{#if ytext !== undefined && awareness !== undefined && folds !== undefined}
		<VisualEditor
			{ytext}
			{awareness}
			{registry}
			{user}
			locale={data.locale}
			timeZone={data.timeZone}
			{folds}
		/>
		<SourceEditor {ytext} {awareness} {registry} {lint} {user} {folds} />
	{/if}
</main>
