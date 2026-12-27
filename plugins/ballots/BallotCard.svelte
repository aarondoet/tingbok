<!-- One ballot: the text put to the vote, the turnout, and what its reader can do; its result once it is closed. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, Badge, Button, Heading, P } from "@tingbok/plugin-sdk/ui";
	import type { BallotView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { countsText, modeLabel } from "./labels.ts";
	import ManageBallot from "./ManageBallot.svelte";
	import type { Option } from "./model.ts";
	import { forgetBallot } from "./papers.ts";
	import VoteBox from "./VoteBox.svelte";

	type Props = {
		protocolId: string;
		ballot: BallotView;
		canRun: boolean;
		onchanged: () => Promise<void>;
	};
	const { protocolId, ballot, canRun, onchanged }: Props = $props();

	const uid = $props.id();
	const actions = usePluginActions("tingbok:ballots");
	const own = $derived({ protocol: protocolId, ballot: ballot.id });
	const isOpen = $derived(ballot.state === "open");
	let busy = $state(false);

	$effect(() => {
		if (!isOpen) forgetBallot(localStorage, ballot.id);
	});

	async function write() {
		busy = true;
		// Whether it worked is what the ballot says when it is asked for again.
		await actions.write(own).catch(() => undefined);
		await onchanged();
		busy = false;
	}
</script>

<article
	class="space-y-2 rounded border border-border p-3"
	aria-labelledby={`${uid}-title`}
>
	<div class="flex flex-wrap items-center gap-2">
		<Heading level={2} id={`${uid}-title`}>
			{m.vote_heading({ id: ballot.motionId })}
		</Heading>
		<Badge color={isOpen ? "success" : "neutral"}>
			{isOpen ? m.state_open() : m.state_closed()}
		</Badge>
		<span class="text-sm">{modeLabel(ballot.mode)}</span>
	</div>
	{#if ballot.question !== ""}
		<p class="whitespace-pre-wrap">{ballot.question}</p>
	{/if}
	{#if isOpen}
		{#if ballot.mode !== "counts"}
			<P>{m.turnout({ voted: ballot.voted, heads: ballot.heads })}</P>
		{/if}
		{#if ballot.mine}
			<VoteBox
				ballot={{
					ballotId: ballot.id,
					mode: ballot.mode as "named" | "secret",
					...ballot.mine,
				}}
				subject={ballot.motionId}
				vote={(option) => actions.vote({ ...own, option: option as Option })}
				collect={(blinded) => actions.papers({ ...own, blinded })}
				onvoted={onchanged}
			/>
		{/if}
		{#if ballot.voters}
			<ManageBallot {protocolId} {ballot} voters={ballot.voters} {onchanged} />
		{/if}
	{:else if ballot.result}
		<P>{countsText(ballot.result.counts)}</P>
		{#if ballot.result.weightedVotes !== undefined}
			<P>{m.weighted_text({ votes: ballot.result.weightedVotes })}</P>
		{/if}
		{#if canRun && ballot.written !== "written"}
			<Alert kind={ballot.written === "failed" ? "warning" : "info"}>
				<p>
					{ballot.written === "failed" ? m.write_failed() : m.write_pending()}
				</p>
				<Button type="button" color="secondary" disabled={busy} onclick={write}>
					{m.write_again()}
				</Button>
			</Alert>
		{/if}
	{/if}
</article>
