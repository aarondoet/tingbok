<!--
	A list of events, one row per event. The row is `EventRow` unless the consumer gives its own row component.
	An empty list says so in text.
-->
<script lang="ts">
	import type { Component } from "svelte";
	import { P } from "@tingbok/plugin-sdk/ui";
	import EventRow from "./EventRow.svelte";
	import type { EventItem } from "./types.ts";
	import { m } from "./i18n.gen.js";

	let {
		events,
		row = EventRow,
	}: { events: EventItem[]; row?: Component<{ event: EventItem }> } = $props();
</script>

{#if events.length === 0}
	<P>{m.events_empty()}</P>
{:else}
	<ol class="flex flex-col gap-2">
		{#each events as event (event.id)}
			{const Row = $derived(row)}
			<li class="flex flex-col gap-1">
				<Row {event} />
			</li>
		{/each}
	</ol>
{/if}
