<!-- What a motion says now, where it is only read: status, text, proposers, category and votes. -->
<script lang="ts">
	import { Badge } from "@tingbok/plugin-sdk/ui";
	import type { MotionDto } from "./actions.ts";
	import CategoryLine from "./CategoryLine.svelte";
	import { m } from "./i18n.gen.js";
	import { statusColour, statusLabel } from "./labels.ts";
	import Proposers from "./Proposers.svelte";
	import VoteBar from "./VoteBar.svelte";

	const {
		motion,
		people,
	}: {
		motion: MotionDto;
		/** Whether proposers resolve to people. */
		people: boolean;
	} = $props();
</script>

<div class="space-y-2">
	<p class="flex flex-wrap items-center gap-2">
		<Badge color={statusColour(motion.status)}>
			{statusLabel(motion.status)}
		</Badge>
		{#if motion.draft}<Badge color="warning">{m.draft()}</Badge>{/if}
		<span>{motion.typeName}</span>
	</p>
	{#if motion.rationale}
		<p>{m.rationale({ text: motion.rationale })}</p>
	{/if}
	<p class="whitespace-pre-wrap">{motion.body}</p>
	<div class="space-y-1 text-sm">
		<Proposers proposers={motion.proposers} />
		{#if !people && motion.proposers.length > 0}
			<p>{m.enable_people()}</p>
		{/if}
		{#if motion.category}
			<CategoryLine category={motion.category} />
		{/if}
		{#if motion.votes}<VoteBar votes={motion.votes} />{/if}
	</div>
</div>
