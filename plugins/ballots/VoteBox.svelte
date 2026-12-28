<!--
	Where a voter votes on their own device. A vote by name can be replaced where the ballot allows it. In a secret ballot the device first collects the voter's papers, as soon
	as the ballot is shown and not only when the vote is sent, so that the two do not follow each other. Each vote is
	asked about once more, because in most ballots it is final. Other plugins show it as well (`VoteBox` of the client exports).
-->
<script lang="ts">
	import {
		Alert,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		P,
		requestConfirmation,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";
	import { optionLabel } from "./labels.ts";
	import { type BallotOption, OPTIONS } from "./model.ts";
	import {
		blankPapers,
		blindedOf,
		castVote,
		keepPapers,
		type Paper,
		readPapers,
		signPapers,
	} from "./papers.ts";
	import type { VoteBoxProps } from "./types.ts";

	const { ballot, subject, vote, collect, onvoted }: VoteBoxProps = $props();

	const options = $derived<readonly BallotOption[]>(
		ballot.options ?? OPTIONS.map((id) => ({ id, label: optionLabel(id) })),
	);
	const isSecret = $derived(ballot.mode === "secret");
	const isChangeable = $derived(ballot.changeable === true);
	/** The last vote from here, until the ballot that is handed in knows it. */
	let sent = $state<string>();
	const choice = $derived(
		options.find(({ id }) => id === (sent ?? ballot.choice)),
	);
	let papers = $state.raw<Paper[]>([]);
	let problem = $state<
		"elsewhere" | "papers" | "vote" | "closed" | "invalid"
	>();
	let busy = $state(false);

	const ready = $derived(papers.filter((paper) => paper.state === "ready"));
	const isDone = $derived(
		isSecret
			? papers.length > 0 && ready.length === 0
			: ballot.status === "done",
	);
	const canVote = $derived(
		isSecret ? ready.length > 0 : isChangeable || !isDone,
	);

	/** Keeps the papers on this device before anything is sent or shown. */
	function keep(next: Paper[]) {
		keepPapers(
			localStorage,
			{ ballot: ballot.ballotId, personId: ballot.personId },
			next,
		);
		return next;
	}

	/** Two tabs of one browser must not make papers at the same time: only those of one would get signed. */
	const alone = (work: () => Promise<void>) =>
		navigator.locks.request(`tingbok-ballots:${ballot.ballotId}`, work);

	async function collectOnce() {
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
		let found = readPapers(localStorage, ballot.ballotId, ballot.personId);
		if (found === undefined) {
			if (ballot.status === "done") {
				problem = "elsewhere";
				return;
			}
			found = keep(await blankPapers(ballot.publicKey!, ballot.heads));
		}
		const blinded = blindedOf(found);
		if (blinded.length > 0) {
			const answer = await collect!(blinded);
			if (answer.outcome !== "issued") {
				problem = answer.outcome === "already" ? "elsewhere" : "papers";
				return;
			}
			found = keep(
				await signPapers(ballot.publicKey!, found, answer.signatures),
			);
		}
		papers = found;
	}
	onMount(() => {
		if (isSecret) void collectOnce();
	});

	async function send(option: string) {
		if (!isSecret) return vote!(option);
		const outcome = await castVote(ballot.ballotId, ready[0]!, option);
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

	async function choose(option: BallotOption) {
		if (!(await requestConfirmation(confirmVote, option))) return;
		busy = true;
		problem = undefined;
		try {
			const { outcome } = await send(option.id);
			if (outcome === "invalid") problem = "invalid";
			else if (outcome !== "counted" && outcome !== "already") {
				problem = "closed";
			} else if (isChangeable) sent = option.id;
			await onvoted?.();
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
}: Parameters<ConfirmationSnippet<BallotOption>>[0])}
	<ConfirmDialog
		title={m.confirm_vote({
			option: option.label,
			id: subject,
		})}
		confirmLabel={m.confirm_vote_button()}
		onconfirm={confirm}
		onabort={abort}
	>
		{isChangeable ? m.confirm_vote_changeable() : m.confirm_vote_text()}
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
			{:else if !isSecret && ballot.heads > 1}
				{m.vote_for_others({ heads: ballot.heads })}
			{:else}
				{m.vote_prompt()}
			{/if}
		</P>
		<div
			role="group"
			aria-label={m.your_vote({ id: subject })}
			class="flex flex-wrap gap-2"
		>
			{#each options as option (option.id)}
				<Button
					type="button"
					color="secondary"
					class="min-h-14 min-w-28 text-base"
					aria-pressed={isChangeable ? option === choice : undefined}
					disabled={busy}
					onclick={() => choose(option)}
				>
					{option.label}
				</Button>
			{/each}
		</div>
		{#if isSecret}
			<P>{m.secret_note()}</P>
		{/if}
	{/if}
	<div role="status">
		{#if isChangeable && choice !== undefined}
			<P>{m.voted_changeable({ option: choice.label })}</P>
		{:else if isDone}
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
			<Button
				type="button"
				color="secondary"
				disabled={busy}
				onclick={collectOnce}
			>
				{m.try_again()}
			</Button>
		</Alert>
	{:else if problem === "vote"}
		<Alert kind="danger">{m.vote_failed()}</Alert>
	{:else if problem === "closed"}
		<Alert kind="warning">{m.vote_closed()}</Alert>
	{:else if problem === "invalid"}
		<Alert kind="danger">{m.vote_invalid()}</Alert>
	{/if}
</div>
