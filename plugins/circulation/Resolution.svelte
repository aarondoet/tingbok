<!--
	One resolution as its reader sees it: the text and files, the vote while it runs, the result afterwards, and what the
	reader may do. Reading needs no JavaScript, voting does.
-->
<script lang="ts">
	import { usePlugin, usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		A,
		Alert,
		Badge,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		Field,
		Heading,
		NoScriptNotice,
		P,
		requestConfirmation,
		Textarea,
	} from "@tingbok/plugin-sdk/ui";
	import type { ResolutionView } from "./actions.ts";
	import DraftTools from "./DraftTools.svelte";
	import { m } from "./i18n.gen.js";
	import { reasonText, stateColor, stateText, votesText } from "./labels.ts";
	import { filePath } from "./paths.ts";
	import { compactCounts } from "./record.ts";
	import { COMMENT_MAX } from "./types.ts";

	type Props = {
		view: ResolutionView;
		/** Who votes: whoever is signed in, or whoever has the personal link. */
		who: { id: string } | { token: string };
		reload: () => Promise<void>;
	};
	const { view, who, reload }: Props = $props();

	const actions = usePluginActions("tingbok:circulation");
	const ballots = usePlugin("tingbok:ballots");
	type Ballot = Parameters<NonNullable<typeof ballots>["VoteBox"]>[1]["ballot"];

	const ballot = $derived(view.ballot as Ballot | undefined);
	const token = $derived("token" in who ? who.token : undefined);
	const inType = $derived({ typeId: view.typeId, id: view.id });
	/** Only used in the form, which appears for whoever has one. */
	let comment = $derived(view.comment!);
	let commented = $state<"saved" | "failed">();
	let failed = $state(false);
	let busy = $state(false);

	async function voted() {
		// The vote may be over afterwards, and then the view no longer holds the ballot.
		const { ballotId } = ballot!;
		await actions.settle(who);
		await reload();
		if (view.state !== "open") ballots!.forgetPapers(ballotId);
	}

	async function saveComment(event: SubmitEvent) {
		event.preventDefault();
		commented = undefined;
		try {
			const { done } = await actions.comment({ ...who, text: comment });
			commented = done ? "saved" : "failed";
		} catch {
			commented = "failed";
		}
	}

	async function end(how: "close" | "withdraw") {
		if (!(await requestConfirmation(confirmEnd, how))) return;
		failed = false;
		busy = true;
		try {
			failed = !(await actions[how](inType)).done;
			await reload();
		} catch {
			failed = true;
		} finally {
			busy = false;
		}
	}

	const chosen = $derived(
		view.voters === undefined
			? []
			: ([
					[m.record_for, view.voters.for],
					[m.record_against, view.voters.against],
					[m.record_abstain, view.voters.abstain],
				] as const),
	);
</script>

{#snippet confirmEnd({
	confirm,
	abort,
	data: how,
}: Parameters<ConfirmationSnippet<"close" | "withdraw">>[0])}
	{const closes = $derived(how === "close")}
	<ConfirmDialog
		title={closes
			? m.close_title({ id: view.id })
			: m.withdraw_title({ id: view.id })}
		confirmLabel={closes ? m.close() : m.withdraw()}
		danger={!closes}
		onconfirm={confirm}
		onabort={abort}
	>
		<P>{closes ? m.close_text() : m.withdraw_text()}</P>
	</ConfirmDialog>
{/snippet}

<article class="max-w-prose space-y-4">
	<Heading level={1}>{`${view.id} ${view.title}`}</Heading>
	<P>
		<Badge color={stateColor(view.state)}>{stateText(view.state)}</Badge>
		<span>{view.typeName}</span>
		{#if view.kind !== undefined}
			<span>{`· ${view.kind}`}</span>
		{/if}
	</P>
	{#if view.state === "open" || view.state === "draft"}
		<P>
			{m.deadline({
				deadline: Temporal.PlainDateTime.from(view.deadline),
				zone: view.timeZone,
			})}
		</P>
	{/if}

	{#if view.body !== ""}
		<p class="text-sm break-words whitespace-pre-line">{view.body}</p>
	{/if}
	{#if view.approves !== undefined}
		<P>
			<span>{m.approves()}</span>
			<A href={`/protocols/${view.approves.slug}`}>{view.approves.name}</A>
		</P>
	{/if}
	{#if view.files.length > 0}
		<section class="space-y-1" aria-labelledby="circulation-files">
			<Heading level={2} id="circulation-files">{m.files()}</Heading>
			<ul class="list-disc pl-5 text-sm">
				{#each view.files as file (file.id)}
					<li>
						<A standalone href={filePath(file.id, token)} download>
							{file.name}
						</A>
						<span class="text-muted">
							{m.file_size({ size: Math.ceil(file.size / 1024) })}
						</span>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if view.terms !== undefined}
		<section class="space-y-1" aria-labelledby="circulation-terms">
			<Heading level={2} id="circulation-terms">{m.terms()}</Heading>
			<ul class="list-disc pl-5 text-sm">
				<li>
					{view.terms.unanimous
						? m.terms_unanimous()
						: m.terms_category({ category: view.terms.category })}
				</li>
				{#if view.terms.participation > 0}
					<li>
						{m.terms_participation({ percent: view.terms.participation })}
					</li>
				{/if}
				<li>
					{view.terms.mode === "secret"
						? m.terms_secret()
						: view.terms.names
							? m.terms_names()
							: m.terms_named()}
				</li>
				{#if view.terms.changeable}
					<li>{m.terms_changeable()}</li>
				{/if}
			</ul>
		</section>
	{/if}

	{#if view.mayEdit}
		<DraftTools {view} {reload} />
	{/if}

	{#if view.state === "open"}
		<section class="space-y-3" aria-labelledby="circulation-vote">
			<Heading level={2} id="circulation-vote">{m.vote()}</Heading>
			{#if view.turnout !== undefined}
				<P>{m.turnout(view.turnout)}</P>
			{:else}
				<P role="status">{m.preparing()}</P>
			{/if}
			{#if ballot !== undefined && ballots !== undefined}
				<NoScriptNotice />
				<ballots.VoteBox
					{ballot}
					subject={view.id}
					vote={(option) => actions.vote({ ...who, option: option as "for" })}
					collect={(blinded) =>
						actions.papers({ ...who, blinded }) as Promise<never>}
					onvoted={voted}
				/>
			{/if}
			{#if view.comment !== undefined}
				<form class="space-y-2" onsubmit={saveComment}>
					<Field label={m.comment()} hint={m.comment_hint()}>
						<Textarea bind:value={comment} maxlength={COMMENT_MAX} />
					</Field>
					<Button type="submit" color="secondary">{m.comment_save()}</Button>
					<div role="status">
						{#if commented === "saved"}
							<P>{m.comment_saved()}</P>
						{/if}
					</div>
					{#if commented === "failed"}
						<Alert kind="danger">{m.comment_failed()}</Alert>
					{/if}
				</form>
			{/if}
		</section>
	{/if}

	{#if view.result !== undefined}
		{const result = $derived(view.result)}
		<section class="space-y-2" aria-labelledby="circulation-result">
			<Heading level={2} id="circulation-result">{m.result()}</Heading>
			<P>
				<strong>{stateText(view.state)}</strong>
				<span>
					{m.at({ at: Temporal.PlainDateTime.from(result.closedAt) })}
				</span>
			</P>
			{#if result.reason !== undefined}
				<P>{reasonText(result.reason)}</P>
			{/if}
			{#if result.counts !== undefined && result.voters !== undefined}
				<P>
					{m.result_votes({
						votes: votesText(compactCounts(result.counts)),
						voters: result.voters,
					})}
				</P>
			{/if}
			{#if result.weights !== undefined}
				<P>
					{m.record_weighted({
						votes: votesText(compactCounts(result.weights)),
					})}
				</P>
			{/if}
			{#if result.byLink > 0}
				<P>{m.record_by_link({ count: result.byLink })}</P>
			{/if}
			{#if result.motionId !== undefined}
				<P>
					<A standalone href={`/x/builtin/motions/${result.motionId}`}>
						{m.record_motion({ id: result.motionId })}
					</A>
				</P>
			{/if}
			{#each chosen as [label, names], index (index)}
				{#if names.length > 0}
					<P>{label({ names: names.join(", ") })}</P>
				{/if}
			{/each}
			{#if view.linkVoters !== undefined && view.linkVoters.length > 0}
				<P>{m.link_voters({ names: view.linkVoters.join(", ") })}</P>
			{/if}
		</section>
		{#if view.comments.length > 0}
			<section class="space-y-2" aria-labelledby="circulation-comments">
				<Heading level={2} id="circulation-comments">{m.comments()}</Heading>
				<dl class="space-y-2 text-sm">
					{#each view.comments as { name, text }, index (index)}
						<div>
							<dt class="font-medium">{name}</dt>
							<dd class="break-words whitespace-pre-line">{text}</dd>
						</div>
					{/each}
				</dl>
			</section>
		{/if}
	{/if}

	{#if view.mayEnd}
		<div class="flex flex-wrap gap-2">
			<Button color="secondary" disabled={busy} onclick={() => end("close")}>
				{m.close()}
			</Button>
			<Button color="secondary" disabled={busy} onclick={() => end("withdraw")}>
				{m.withdraw()}
			</Button>
		</div>
	{/if}
	{#if failed}
		<Alert kind="danger">{m.action_failed()}</Alert>
	{/if}
</article>
