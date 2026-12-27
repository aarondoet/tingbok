<!--
	The votes in the sidebar of a protocol: a link to vote while a ballot is open, and the way to the page for whoever
	runs the votes. It takes no space when there is neither.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { A, P } from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import { m } from "./i18n.gen.js";
	import { votesPage } from "./paths.ts";
	import { watchBallots } from "./watch.svelte.ts";

	const { protocolId }: { protocolId: string } = $props();

	const actions = usePluginActions("tingbok:ballots");
	const votes = watchBallots(
		() => protocolId,
		() => untrack(() => actions.overview({ protocol: protocolId })),
	);
	const open = $derived(
		(votes.answer?.ballots ?? []).filter((ballot) => ballot.state === "open"),
	);
	const runs = $derived(votes.answer?.canEdit === true && votes.answer.live);
</script>

{#if open.length > 0 || runs}
	<section
		class="space-y-1 rounded border border-border p-3 text-sm"
		aria-labelledby="ballots-title"
	>
		<h2 id="ballots-title" class="font-semibold">{m.heading()}</h2>
		{#each open as ballot (ballot.id)}
			<P>
				{m.open_now({ id: ballot.motionId })}
				{m.turnout({ voted: ballot.voted, heads: ballot.heads })}
			</P>
		{/each}
		<A standalone href={votesPage(protocolId)}>
			{open.some((ballot) => ballot.mine?.status === "open")
				? m.vote_now()
				: m.open_page()}
		</A>
	</section>
{/if}
