<!-- The open and closed ballots of a protocol, kept up to date, with the form for a new one. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { A, Alert, P } from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import type { Overview } from "./actions.ts";
	import BallotCard from "./BallotCard.svelte";
	import { m } from "./i18n.gen.js";
	import OpenVote from "./OpenVote.svelte";
	import { watchBallots } from "./watch.svelte.ts";

	type Props = {
		protocolId: string;
		initial: Overview | undefined;
		motionId: string | undefined;
	};
	const { protocolId, initial, motionId }: Props = $props();

	const actions = usePluginActions("tingbok:ballots");
	// The page is made anew for another protocol, so what it starts with is fixed.
	const votes = watchBallots(
		() => protocolId,
		() => untrack(() => actions.overview({ protocol: protocolId })),
		untrack(() => initial),
	);
	const ballots = $derived(votes.answer?.ballots ?? []);
	const canRun = $derived(votes.answer?.canEdit === true);
	/** Changes when a ballot opens or closes: then other motions can be voted on. */
	const version = $derived(
		ballots.map(({ id, state, written }) => `${id} ${state} ${written}`).join(),
	);
</script>

{#if votes.answer?.slug !== undefined}
	<P>
		<A standalone href={`/protocols/${votes.answer.slug}`}>
			{m.back_to_protocol()}
		</A>
	</P>
{/if}
{#if votes.failed}
	<Alert kind="warning">{m.load_failed()}</Alert>
{/if}
{#if ballots.length === 0 && votes.answer !== undefined}
	<P>{m.none()}</P>
{/if}
{#each ballots as ballot (ballot.id)}
	<BallotCard {protocolId} {ballot} {canRun} onchanged={votes.refresh} />
{/each}
{#if canRun && votes.answer?.live}
	<OpenVote {protocolId} {motionId} {version} onopened={votes.refresh} />
{/if}
