<!--
	One poll as its reader sees it: the text, the form for their answer, the answers as far as they may see them, the date
	that was chosen, and what the organiser may do. Reading needs no JavaScript, answering does.
-->
<script lang="ts">
	import { usePlugin, usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		A,
		Alert,
		Badge,
		Heading,
		NoScriptNotice,
		P,
	} from "@tingbok/plugin-sdk/ui";
	import type { PollView } from "./actions.ts";
	import AnswerForm from "./AnswerForm.svelte";
	import DecideForm from "./DecideForm.svelte";
	import { m } from "./i18n.gen.js";
	import { optionText, stateColor, stateText } from "./labels.ts";
	import OrganiserTools from "./OrganiserTools.svelte";
	import Results from "./Results.svelte";

	type Props = {
		view: PollView;
		/** Who answers: whoever is signed in, or whoever has a link. */
		who: { id: string } | { token: string };
		reload: (token?: string) => Promise<void>;
	};
	const { view, who, reload }: Props = $props();

	const actions = usePluginActions("tingbok:polls");
	const ballots = usePlugin("tingbok:ballots");
	type Ballot = Parameters<NonNullable<typeof ballots>["VoteBox"]>[1]["ballot"];

	const ballot = $derived(view.ballot as Ballot | undefined);
	const chosen = $derived(view.options.find(({ id }) => id === view.chosen));

	/** Who sees the answer of the reader. */
	const audience = $derived(
		view.anonymous
			? m.who_sees_nobody()
			: !view.open
				? m.who_sees_organiser({ organiser: view.organiser })
				: view.kind === "dates"
					? m.who_sees_open()
					: m.who_sees_open_later({ organiser: view.organiser }),
	);

	async function voted() {
		// The poll may be over afterwards, and then the view no longer holds the ballot.
		const { ballotId } = ballot!;
		await reload();
		if (view.state !== "open") ballots!.forgetPapers(ballotId);
	}
</script>

<article class="max-w-prose space-y-4">
	<Heading level={1}>{view.title}</Heading>
	<P>
		<Badge color={stateColor(view.state)}>{stateText(view.state)}</Badge>
		<span>{m.organiser({ name: view.organiser })}</span>
	</P>
	{#if view.body !== ""}
		<p class="text-sm break-words whitespace-pre-line">{view.body}</p>
	{/if}
	{#if view.state === "open" && view.deadline !== undefined}
		<P>
			{m.until({
				deadline: Temporal.PlainDateTime.from(view.deadline),
				zone: view.timeZone,
			})}
		</P>
	{/if}
	{#if view.kind === "dates"}
		<P>{m.zone({ zone: view.timeZone })}</P>
	{/if}

	{#if chosen !== undefined}
		<Alert kind="success">
			<p>{m.decision({ date: optionText(chosen) })}</p>
			{#if view.outcome === "meeting"}
				<p>{m.decision_meeting()}</p>
			{:else if view.outcome === "event"}
				<p>{m.decision_event()}</p>
			{/if}
			{#if view.protocol !== undefined}
				<p>
					<A standalone href={`/protocols/${view.protocol}`}>
						{m.decision_protocol()}
					</A>
				</p>
			{/if}
		</Alert>
	{/if}

	{#if view.mayAnswer}
		<section class="space-y-3" aria-labelledby="polls-answer">
			<Heading level={2} id="polls-answer">{m.answer()}</Heading>
			<P>{audience}</P>
			<NoScriptNotice />
			{#if !view.anonymous}
				<AnswerForm {view} {who} {reload} />
			{:else if ballot === undefined || ballots === undefined}
				<P role="status">{m.preparing()}</P>
			{:else}
				<ballots.VoteBox
					{ballot}
					subject={view.title}
					collect={(blinded) =>
						actions.papers({ ...who, blinded }) as Promise<never>}
					onvoted={voted}
				/>
			{/if}
		</section>
	{/if}

	<section class="space-y-3" aria-labelledby="polls-result">
		<Heading level={2} id="polls-result">
			{view.state === "open" ? m.answers() : m.result()}
		</Heading>
		{#if view.turnout !== undefined}
			<P>{m.turnout(view.turnout)}</P>
		{/if}
		{#if view.counts !== undefined}
			<Results {view} counts={view.counts} />
		{:else if view.kind === "question"}
			<P>{m.result_later()}</P>
		{:else}
			<P>{m.result_organiser({ organiser: view.organiser })}</P>
		{/if}
	</section>

	{#if view.mine}
		{#if view.kind === "dates" && view.state !== "decided"}
			<DecideForm {view} {reload} />
		{/if}
		<OrganiserTools {view} {reload} />
	{/if}
</article>
