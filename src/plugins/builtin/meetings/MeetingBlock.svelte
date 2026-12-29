<!--
	A meeting block in the text: its date, its title, its location, its online meeting URL and its agenda. The block is a plan for the
	planned protocol the compile creates; the text shows what was written.
-->
<script lang="ts">
	import { A } from "@tingbok/plugin-sdk/ui";
	import { shownMeeting } from "./block.ts";
	import { m } from "./i18n.gen.js";

	const {
		attributes,
	}: {
		protocolId: string;
		attributes: Record<string, unknown>;
		body: string;
	} = $props();

	const { date, title, location, url, agenda } = $derived(
		shownMeeting(attributes),
	);
</script>

<section class="meeting-block" aria-label={m.block_label()}>
	<p class="text-sm font-medium">
		{[m.block_label(), title].filter(Boolean).join(": ")}
	</p>
	<dl class="grid grid-cols-[auto_1fr] gap-x-3 text-sm">
		<dt>{m.block_date()}</dt>
		<dd>{date}</dd>
		{#if location}
			<dt>{m.block_location()}</dt>
			<dd>{location}</dd>
		{/if}
		{#if url}
			<dt>{m.block_url()}</dt>
			<dd><A href={url}>{url}</A></dd>
		{/if}
	</dl>
	{#if agenda.length > 0}
		<p class="text-sm font-medium">{m.block_agenda()}</p>
		<ul class="list-disc pl-5 text-sm">
			{#each agenda as item, index (index)}
				<li>{item}</li>
			{/each}
		</ul>
	{/if}
</section>
