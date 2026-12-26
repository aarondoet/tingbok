<!--
	The read-only view of a protocol's text (P6-4): each agenda item and subheading is a `<details>`, open
	unless it is an agenda item of a planned protocol, so it collapses without JavaScript. The text is the
	sanitised nodes of `readProtocolText`'s version, rendered as nodes and never as HTML strings.
-->
<script lang="ts">
	import { Details } from "@tingbok/plugin-sdk/ui";
	import HastNodes from "#lib/editor/preview/HastNodes.svelte";
	import type { OutlineItem } from "./outline.ts";
	import AgendaItemActions from "./AgendaItemActions.svelte";
	import OutlineView from "./OutlineView.svelte";

	type Props = {
		items: OutlineItem[];
		/** The protocol on the app's page: its agenda items then show what plugins add to them. */
		protocol?: { id: string; canEdit: boolean };
	};
	let { items, protocol }: Props = $props();

	/** The element of a heading: level 1 is the page's own heading, so the text starts at level 2. */
	const tagOf = (level: number) => `h${Math.max(2, level)}`;
</script>

{#each items as item, index (index)}
	{#if item.kind === "section"}
		<Details open={item.open} class="my-2">
			{#snippet summary()}
				<svelte:element
					this={tagOf(item.level)}
					class="inline text-base font-semibold"
				>
					{item.title}
				</svelte:element>
			{/snippet}
			{#if protocol && item.anchor !== undefined}
				<AgendaItemActions
					protocolId={protocol.id}
					anchor={item.anchor}
					title={item.title}
					canEdit={protocol.canEdit}
				/>
			{/if}
			<OutlineView items={item.items} {protocol} />
		</Details>
	{:else if item.kind === "heading"}
		<svelte:element this={tagOf(item.level)} class="font-semibold">
			{item.title}
		</svelte:element>
	{:else if item.kind === "html"}
		<div class="my-2 max-w-prose">
			<HastNodes nodes={item.nodes} />
		</div>
	{:else}
		<pre class="my-2 overflow-x-auto rounded-sm bg-fg/5 p-2 text-sm"><code
				>{item.source}</code
			></pre>
	{/if}
{/each}
