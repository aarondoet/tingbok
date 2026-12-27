<!--
	The "Upcoming" block where a protocol is read: the events of now for a draft whose reader may see them, else
	the list captured into the text when the protocol was saved or published.
-->
<script lang="ts">
	import type { BlockViewProps } from "@tingbok/plugin-sdk";
	import { P } from "@tingbok/plugin-sdk/ui";
	import { capturedLines } from "./captured.ts";
	import EventList from "./EventList.svelte";
	import { m } from "./i18n.gen.js";
	import type { EventsViewData } from "./types.ts";

	const { body, data }: BlockViewProps<EventsViewData> = $props();

	const captured = $derived(capturedLines(body));
</script>

<div role="group" aria-label={m.block_title()} class="my-2 flex flex-col gap-3">
	<p class="text-sm font-medium">{m.block_title()}</p>
	{#if data.events}
		<P>{m.block_live_note()}</P>
		<EventList events={data.events} />
	{:else if captured.length === 0}
		<P>{m.block_empty()}</P>
	{:else}
		<ul aria-label={m.block_list_label()} class="list-disc pl-5">
			{#each captured as line, index (index)}
				<li>{line}</li>
			{/each}
		</ul>
	{/if}
</div>
