<!--
	Where a voter votes on their own device. In a secret ballot the device first collects the voter's papers, as soon
	as the ballot is shown and not only when the vote is sent, so that the two do not follow each other. Each vote is
	asked about once more, because it is final.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		P,
		requestConfirmation,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import type { BallotView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { optionLabel } from "./labels.ts";
	import { type Option, OPTIONS } from "./model.ts";
	import {
		blankPapers,
		blindedOf,
		castVote,
		keepPapers,
		type Paper,
		readPapers,
		signPapers,
	} from "./papers.ts";

	type Props = {
		protocolId: string;
		ballot: BallotView;
		mine: NonNullable<BallotView["mine"]>;
		onvoted: () => Promise<void>;
	};
	const { protocolId, ballot, mine, onvoted }: Props = $props();

	const actions = usePluginActions("tingbok:ballots");
	const isSecret = $derived(ballot.mode === "secret");
	let papers = $state.raw<Paper[]>([]);
	let problem = $state<"elsewhere" | "papers" | "vote" | "closed">();
	let busy = $state(false);

	const ready = $derived(papers.filter((paper) => paper.state === "ready"));
	const isDone = $derived(
		isSecret ? papers.length > 0 && ready.length === 0 : mine.status === "done",
	);
	const canVote = $derived(isSecret ? ready.length > 0 : !isDone);

	/** Keeps the papers on this device before anything is sent or shown. */
	function keep(next: Paper[]) {
		keepPapers(
			localStorage,
			{ ballot: ballot.id, personId: mine.personId },
			next,
		);
		return next;
	}

	/** Two tabs of one browser must not make papers at the same time: only those of one would get signed. */
	const alone = (work: () => Promise<void>) =>
		navigator.locks.request(`tingbok-ballots:${ballot.id}`, work);

	async function collect() {
		problem = undefined;
		busy = true;
		try {
			await alone(collectPapers);
		} catch {
			problem = "papers";
		} finally {
			busy = false;
		}
	}

	async function collectPapers() {
		let found = readPapers(localStorage, ballot.id, mine.personId);
		if (found === undefined) {
			if (mine.status === "done") {
				problem = "elsewhere";
				return;
			}
			found = keep(await blankPapers(mine.publicKey!, mine.heads));
		}
		const blinded = blindedOf(found);
		if (blinded.length > 0) {
			const answer = await actions.papers({
				protocol: protocolId,
				ballot: ballot.id,
				blinded,
			});
			if (answer.outcome !== "issued") {
				problem = answer.outcome === "already" ? "elsewhere" : "papers";
				return;
			}
			found = keep(await signPapers(mine.publicKey!, found, answer.signatures));
		}
		papers = found;
	}
	onMount(() => {
		if (isSecret) void collect();
	});

	async function send(option: Option) {
		if (!isSecret) {
			return actions.vote({ protocol: protocolId, ballot: ballot.id, option });
		}
		const outcome = await castVote(ballot.id, ready[0]!, option);
		if (outcome === "counted" || outcome === "already") {
			const rest: Paper[] = ready.slice(1);
			papers = keep([
				...papers.filter((paper) => paper.state === "used"),
				{ state: "used" },
				...rest,
			]);
		}
		return { outcome };
	}

	async function vote(option: Option) {
		if (!(await requestConfirmation(confirmVote, option))) return;
		busy = true;
		problem = undefined;
		try {
			const { outcome } = await send(option);
			if (outcome !== "counted" && outcome !== "already") problem = "closed";
			await onvoted();
		} catch {
			problem = "vote";
		} finally {
			busy = false;
		}
	}
</script>

{#snippet confirmVote({
	confirm,
	abort,
	data: option,
}: Parameters<ConfirmationSnippet<Option>>[0])}
	<ConfirmDialog
		title={m.confirm_vote({
			option: optionLabel(option),
			id: ballot.motionId,
		})}
		confirmLabel={m.confirm_vote_button()}
		onconfirm={confirm}
		onabort={abort}
	>
		{m.confirm_vote_text()}
	</ConfirmDialog>
{/snippet}

<div class="space-y-2">
	{#if canVote}
		<P>
			{#if isSecret && papers.length > 1}
				{m.paper_of({
					number: papers.length - ready.length + 1,
					count: papers.length,
				})}
			{:else if !isSecret && mine.heads > 1}
				{m.vote_for_others({ heads: mine.heads })}
			{:else}
				{m.vote_prompt()}
			{/if}
		</P>
		<div
			role="group"
			aria-label={m.your_vote({ id: ballot.motionId })}
			class="flex flex-wrap gap-2"
		>
			{#each OPTIONS as option (option)}
				<Button
					type="button"
					color="secondary"
					class="min-h-14 min-w-28 text-base"
					disabled={busy}
					onclick={() => vote(option)}
				>
					{optionLabel(option)}
				</Button>
			{/each}
		</div>
		{#if isSecret}
			<P>{m.secret_note()}</P>
		{/if}
	{/if}
	<div role="status">
		{#if isDone}
			<P>{m.voted()}</P>
		{:else if isSecret && busy && !canVote}
			<P>{m.collecting()}</P>
		{/if}
	</div>
	{#if problem === "elsewhere"}
		<Alert kind="warning">{m.papers_elsewhere()}</Alert>
	{:else if problem === "papers"}
		<Alert kind="danger">
			<p>{m.papers_failed()}</p>
			<Button type="button" color="secondary" disabled={busy} onclick={collect}>
				{m.try_again()}
			</Button>
		</Alert>
	{:else if problem === "vote"}
		<Alert kind="danger">{m.vote_failed()}</Alert>
	{:else if problem === "closed"}
		<Alert kind="warning">{m.vote_closed()}</Alert>
	{/if}
</div>
