<!-- What whoever runs a vote does while it is open: count or call the roll, then close it, or cancel it. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Badge,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		Details,
		P,
		requestConfirmation,
	} from "@tingbok/plugin-sdk/ui";
	import type { BallotView } from "./actions.ts";
	import CountEntry from "./CountEntry.svelte";
	import { m } from "./i18n.gen.js";
	import { countsText } from "./labels.ts";
	import {
		compactOf,
		type Counts,
		countsFrom,
		nothingTyped,
		noVotes,
		type Option,
		totalOf,
	} from "./model.ts";
	import RollCall from "./RollCall.svelte";
	import WeightEntry from "./WeightEntry.svelte";

	type Props = {
		protocolId: string;
		ballot: BallotView;
		voters: NonNullable<BallotView["voters"]>;
		onchanged: () => Promise<void>;
	};
	const { protocolId, ballot, voters, onchanged }: Props = $props();

	const actions = usePluginActions("tingbok:ballots");
	const inBallot = $derived({ protocol: protocolId, ballot: ballot.id });
	let typed = $state(nothingTyped());
	let weights = $state(nothingTyped());
	let problem = $state<"number" | "too-many" | "gone" | "refused" | "failed">();
	let busy = $state(false);

	/** The votes that can still be cast on paper: those of the voters who collected none on a device. */
	const onPaper = $derived(
		voters
			.filter((voter) => voter.status === "missing")
			.reduce((sum, voter) => sum + voter.heads, 0),
	);
	const isCounted = $derived(
		ballot.mode === "counts" || (ballot.mode === "secret" && onPaper > 0),
	);

	async function enter(person: string, option: Option | null) {
		problem = undefined;
		const stored = await actions
			.enter({ ...inBallot, person, option })
			.then(({ outcome }) => outcome === "counted")
			.catch(() => false);
		if (!stored) problem = "refused";
		await onchanged();
		return stored;
	}

	async function run(change: () => Promise<{ outcome: string }>) {
		busy = true;
		problem = undefined;
		try {
			const { outcome } = await change();
			if (outcome === "gone" || outcome === "too-many") problem = outcome;
			await onchanged();
		} catch {
			problem = "failed";
		} finally {
			busy = false;
		}
	}

	async function close() {
		problem = undefined;
		const counts = isCounted ? countsFrom(typed) : noVotes();
		const byWeight = countsFrom(weights);
		if (counts === undefined || byWeight === undefined) {
			problem = "number";
			return;
		}
		if (!(await requestConfirmation(confirmClose, counts))) return;
		await run(async () => {
			const answer = await actions.close({
				...inBallot,
				...(isCounted ? { counts } : {}),
				...(totalOf(byWeight) === 0
					? {}
					: { weightedVotes: compactOf(byWeight) }),
			});
			// Whether the result reached the protocol is what the ballot says when it is asked for again.
			if (answer.outcome === "closed") {
				await actions.write(inBallot).catch(() => undefined);
			}
			return answer;
		});
	}

	async function cancel() {
		if (!(await requestConfirmation(confirmCancel, undefined))) return;
		await run(() => actions.cancel(inBallot));
	}
</script>

{#snippet confirmClose({
	confirm,
	abort,
	data: counts,
}: Parameters<ConfirmationSnippet<Counts>>[0])}
	<ConfirmDialog
		title={m.confirm_close({ id: ballot.motionId })}
		confirmLabel={m.close_vote()}
		onconfirm={confirm}
		onabort={abort}
	>
		{#if ballot.mode !== "counts"}
			<p>{m.turnout({ voted: ballot.voted, heads: ballot.heads })}</p>
		{/if}
		{#if isCounted}
			<p>{countsText(counts)}</p>
		{/if}
		{#if ballot.mode === "counts" && ballot.heads > 0 && totalOf(counts) > ballot.heads}
			<Alert kind="warning">
				{m.more_votes_than_voters({
					votes: totalOf(counts),
					heads: ballot.heads,
				})}
			</Alert>
		{/if}
		<p>{m.confirm_close_text()}</p>
	</ConfirmDialog>
{/snippet}

{#snippet confirmCancel({ confirm, abort }: Parameters<ConfirmationSnippet>[0])}
	<ConfirmDialog
		title={m.confirm_cancel({ id: ballot.motionId })}
		confirmLabel={m.cancel_vote()}
		danger
		onconfirm={confirm}
		onabort={abort}
	>
		{m.confirm_cancel_text()}
	</ConfirmDialog>
{/snippet}

<div class="space-y-3 border-t border-border pt-2">
	{#if ballot.mode === "roll-call" || ballot.mode === "named"}
		{#if ballot.mode === "named"}
			<P>{m.enter_for_others()}</P>
		{/if}
		<RollCall {voters} onenter={enter} />
	{:else}
		{#if isCounted}
			{#if ballot.mode === "secret"}
				<P>{m.on_paper({ count: onPaper })}</P>
			{/if}
			<CountEntry
				label={ballot.mode === "secret" ? m.paper_votes() : m.votes_in_room()}
				bind:typed
			/>
		{/if}
		{#if ballot.mode === "counts" && ballot.weighted}
			<WeightEntry bind:typed={weights} />
		{/if}
		{#if voters.length > 0}
			<Details>
				{#snippet summary()}{m.voters({ heads: ballot.heads })}{/snippet}
				<ul class="text-sm">
					{#each voters as voter (voter.personId)}
						<li>
							{voter.heads === 1
								? voter.name
								: m.voter_heads({ name: voter.name, heads: voter.heads })}
							{#if voter.status === "papers"}
								<Badge>{m.status_papers()}</Badge>
							{/if}
						</li>
					{/each}
				</ul>
			</Details>
		{/if}
	{/if}
	{#if problem === "number"}
		<Alert kind="danger">{m.not_a_number()}</Alert>
	{:else if problem === "too-many"}
		<Alert kind="danger">{m.too_many_on_paper()}</Alert>
	{:else if problem === "gone"}
		<Alert kind="warning">{m.already_over()}</Alert>
	{:else if problem === "refused"}
		<Alert kind="danger">{m.enter_refused()}</Alert>
	{:else if problem === "failed"}
		<Alert kind="danger">{m.change_failed()}</Alert>
	{/if}
	<div class="flex flex-wrap gap-2">
		<Button type="button" disabled={busy} onclick={close}>
			{m.close_vote()}
		</Button>
		<Button type="button" color="secondary" disabled={busy} onclick={cancel}>
			{m.cancel_vote()}
		</Button>
	</div>
</div>
