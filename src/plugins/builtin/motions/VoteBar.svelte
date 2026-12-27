<!-- The counts of a vote as every place of the plugin shows them. Another plugin may replace them. -->
<script lang="ts">
	import { Replaceable } from "@tingbok/plugin-sdk/client";
	import type { Votes } from "./block.ts";
	import type { Tally } from "./outcome.ts";
	import VoteCounts from "./VoteCounts.svelte";

	const {
		votes,
		tally,
	}: {
		votes: Votes;
		/** The counts with guests left out, when they can be counted. */
		tally?: Tally | undefined;
	} = $props();
</script>

<Replaceable
	key="builtin:motions/VoteBar"
	component={VoteCounts}
	props={{ votes, ...(tally === undefined ? {} : { tally }) }}
/>
