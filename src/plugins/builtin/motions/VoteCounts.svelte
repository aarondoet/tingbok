<!-- The counts of a vote: the numbers in words, with a bar that shows their share to sighted readers. -->
<script lang="ts">
	import type { Votes } from "./block.ts";
	import { votesText } from "./labels.ts";

	const {
		votes,
		tally,
	}: {
		votes: Votes;
		/** The counts with guests left out, when they can be counted. */
		tally?: { for: number | "M"; against: number; abstain: number } | undefined;
	} = $props();

	const shown = $derived(
		tally === undefined
			? votes
			: (`${tally.for}/${tally.against}/${tally.abstain}` as const),
	);
	// `M` has no number, so there is no share to draw.
	const parts = $derived(
		tally === undefined || tally.for === "M"
			? undefined
			: [
					{ size: tally.for, class: "bg-green-600" },
					{ size: tally.against, class: "bg-danger-600" },
					{ size: tally.abstain, class: "bg-fg/30" },
				],
	);
</script>

<p>{votesText(shown)}</p>
{#if parts}
	<div
		class="flex h-1.5 max-w-64 gap-px overflow-hidden rounded"
		aria-hidden="true"
	>
		{#each parts as part, index (index)}
			<div class={part.class} style={`flex: ${part.size} 1 0`}></div>
		{/each}
	</div>
{/if}
