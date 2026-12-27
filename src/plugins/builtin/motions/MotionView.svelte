<!--
	A `motion` or `decision` block where a protocol is read: its number, status, text, proposers, category and
	votes. The card with its form is for the editors (`MotionCard`).
-->
<script lang="ts">
	import type { BlockViewProps } from "@tingbok/plugin-sdk";
	import { A, Badge } from "@tingbok/plugin-sdk/ui";
	import type { MotionViewData } from "./actions.ts";
	import CategoryLine from "./CategoryLine.svelte";
	import { m } from "./i18n.gen.js";
	import { statusColour, statusLabel, votesText } from "./labels.ts";
	import Proposers from "./Proposers.svelte";
	import VoteBar from "./VoteBar.svelte";

	const { body, data }: BlockViewProps<MotionViewData> = $props();

	const title = $derived(
		data.id === undefined ? m.motion_new() : m.motion_name({ id: data.id }),
	);
</script>

<div
	role="group"
	class="my-2 space-y-1 rounded border border-border p-2 text-sm"
	aria-label={title}
>
	<p class="flex flex-wrap items-center gap-2">
		<strong>
			{#if data.linked}
				<A standalone href={`/x/builtin/motions/${data.id}`}>{title}</A>
			{:else}
				{title}
			{/if}
		</strong>
		<Badge color={statusColour(data.status)}>{statusLabel(data.status)}</Badge>
	</p>
	{#if data.rationale}
		<p>{m.rationale({ text: data.rationale })}</p>
	{/if}
	{#if body.trim()}
		<p class="whitespace-pre-wrap">{body.trim()}</p>
	{/if}
	<Proposers proposers={data.proposers} />
	{#if data.category}
		<CategoryLine category={data.category} />
	{/if}
	{#if data.votes}
		<VoteBar votes={data.votes} />
	{/if}
	{#if data.weightedVotes}
		<p>{m.votes_weighted({ votes: votesText(data.weightedVotes) })}</p>
	{/if}
</div>
