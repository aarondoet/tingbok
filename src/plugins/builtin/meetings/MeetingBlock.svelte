<!--
	A meeting block in the text: its date, its title, its location, its online meeting URL and its agenda. The block is a plan for the
	planned protocol the compile creates; the text shows what was written.
-->
<script lang="ts">
	import { A } from "@tingbok/plugin-sdk/ui";
	import { isMeetingUrl } from "./block.ts";
	import { m } from "./i18n.gen.js";

	const {
		attributes,
	}: {
		protocolId: string;
		attributes: Record<string, unknown>;
		body: string;
	} = $props();

	const text = (value: unknown) => (typeof value === "string" ? value : "");
	/** The URL as a link only when it is a valid `https` URL: the text may hold anything while it is typed. */
	const url = $derived(
		isMeetingUrl(text(attributes.url).trim())
			? text(attributes.url).trim()
			: "",
	);
	const agenda = $derived(
		Array.isArray(attributes.agenda)
			? attributes.agenda.filter(
					(item): item is string => typeof item === "string",
				)
			: [],
	);
</script>

<section class="meeting-block" aria-label={m.block_label()}>
	<p class="text-sm font-medium">
		{[m.block_label(), text(attributes.title)].filter(Boolean).join(": ")}
	</p>
	<dl class="grid grid-cols-[auto_1fr] gap-x-3 text-sm">
		<dt>{m.block_date()}</dt>
		<dd>{text(attributes.date)}</dd>
		{#if text(attributes.location)}
			<dt>{m.block_location()}</dt>
			<dd>{text(attributes.location)}</dd>
		{/if}
		{#if url}
			<dt>{m.block_url()}</dt>
			<dd><A href={url}>{url}</A></dd>
		{/if}
	</dl>
	{#if agenda.length > 0}
		<p class="text-sm font-medium">{m.block_agenda()}</p>
		<ul class="list-disc pl-5 text-sm">
			{#each agenda as item (item)}
				<li>{item}</li>
			{/each}
		</ul>
	{/if}
</section>
