<!--
	The read-only view of a protocol's text (P6-4): each agenda item and subheading is a `<details>`, open
	unless it is an agenda item of a planned protocol, so it collapses without JavaScript. The text is the
	sanitised nodes of `readProtocolText`'s version, rendered as nodes and never as HTML strings, and the
	blocks of plugins are shown by the plugins' views (`ReadBlock`).
-->
<script lang="ts">
	import { Details } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import HastNodes from "#lib/editor/preview/HastNodes.svelte";
	import type { OutlineItem } from "./outline.ts";
	import AgendaItemActions from "./AgendaItemActions.svelte";
	import OutlineView from "./OutlineView.svelte";
	import ReadBlock from "./ReadBlock.svelte";

	type Props = {
		items: OutlineItem[];
		/** The protocol whose text it is, and the version of the text. */
		protocolId: string;
		version: "public" | "internal";
		/** On the app's page: the agenda items show what plugins add to them. */
		actions?: { canEdit: boolean };
	};
	let { items, protocolId, version, actions }: Props = $props();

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
			{#if actions && item.anchor !== undefined}
				<AgendaItemActions
					{protocolId}
					anchor={item.anchor}
					title={item.title}
					canEdit={actions.canEdit}
				/>
			{/if}
			<OutlineView items={item.items} {protocolId} {version} {actions} />
		</Details>
	{:else if item.kind === "heading"}
		<svelte:element this={tagOf(item.level)} class="font-semibold">
			{item.title}
		</svelte:element>
	{:else if item.kind === "html"}
		<div class="my-2 max-w-prose">
			<HastNodes nodes={item.nodes} />
		</div>
	{:else if item.kind === "internal"}
		{@const label =
			item.title === undefined
				? m.protocol_view_internal_part()
				: m.protocol_view_internal_part_titled({ title: item.title })}
		<div
			role="group"
			aria-label={label}
			class="my-2 border-l-4 border-border pl-3"
		>
			<p class="text-sm font-medium">{label}</p>
			<OutlineView items={item.items} {protocolId} {version} {actions} />
		</div>
	{:else}
		<ReadBlock block={item} {protocolId} {version} />
	{/if}
{/each}
