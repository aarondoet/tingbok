<!--
	The record of a resolution in the minutes, in the editor's preview and where the protocol is read: what the block
	says, and its text. It loads nothing, so readers see only what stands in the protocol.
-->
<script lang="ts">
	import * as v from "valibot";
	import { m } from "./i18n.gen.js";
	import { recordBlock } from "./record.ts";
	import { recordFacts } from "./sheet.ts";

	const {
		attributes,
		body = "",
	}: {
		attributes: Readonly<Record<string, unknown>>;
		body?: string;
	} = $props();

	const parsed = $derived(v.safeParse(recordBlock, attributes));
</script>

<section class="circulation-block space-y-1" aria-label={m.block_label()}>
	{#if parsed.success}
		<p class="text-sm font-medium">
			{[parsed.output.resolution, parsed.output.title]
				.filter(Boolean)
				.join(" ")}
		</p>
		<ul class="text-sm">
			{#each recordFacts(parsed.output) as fact, index (index)}
				<li>{fact}</li>
			{/each}
		</ul>
	{:else}
		<p class="text-sm">{m.block_invalid()}</p>
	{/if}
	{#if body.trim() !== ""}
		<p class="text-sm break-words whitespace-pre-wrap">{body.trim()}</p>
	{/if}
</section>
