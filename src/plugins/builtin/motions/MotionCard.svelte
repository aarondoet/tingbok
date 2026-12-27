<!--
	A `motion` or `decision` block in the preview: its status, proposers, category and votes, the outcome the
	category proposes with "Apply", and the form that records a vote. Needs JavaScript.
-->
<script lang="ts">
	import {
		Slot,
		usePluginAccess,
		usePluginActions,
	} from "@tingbok/plugin-sdk/client";
	import {
		A,
		Alert,
		Badge,
		Button,
		type ComboboxOption,
		Details,
		Field,
		Input,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import type { CardDto } from "./actions.ts";
	import {
		CASTING,
		type Casting,
		MOTION_ID,
		PLACEHOLDER,
		RATIONALE_MAX,
		STATUSES,
	} from "./block.ts";
	import CategoryLine from "./CategoryLine.svelte";
	import { m } from "./i18n.gen.js";
	import {
		reasonText,
		refusalText,
		statusColour,
		statusLabel,
		votesText,
	} from "./labels.ts";
	import Proposers from "./Proposers.svelte";
	import VoteBar from "./VoteBar.svelte";

	const {
		protocolId,
		attributes,
		body = "",
	}: {
		lang?: string;
		source?: string;
		body?: string;
		protocolId: string;
		attributes: Readonly<Record<string, unknown>>;
	} = $props();

	const actions = usePluginActions("builtin:motions");
	const access = usePluginAccess();
	const PersonPicker = $derived(access.get("builtin:people")?.PersonPicker);

	const id = $derived(
		typeof attributes.id === "string" && MOTION_ID.test(attributes.id)
			? attributes.id
			: undefined,
	);
	const title = $derived(id ? m.motion_name({ id }) : m.motion_new());

	let card = $state.raw<CardDto | undefined>();
	let failed = $state(false);
	/** Why the last write was refused. */
	let refused = $state("");
	let busy = $state(false);

	const blank = () => ({
		for: "",
		against: "",
		abstain: "",
		status: "",
		rationale: "",
		time: "",
		weightedVotes: "",
		casting: "",
		proposers: [] as ComboboxOption[],
	});
	let form = $state(blank());
	/** The form as it was filled, so that only what the person changed is written. */
	let filled = blank();

	function fill(found: CardDto) {
		const next = blank();
		const votes = found.votes;
		if (typeof votes === "string") {
			[next.for, next.against, next.abstain] = votes.split("/") as [
				string,
				string,
				string,
			];
		} else if (found.tally) {
			next.for = String(found.tally.for);
			next.against = String(found.tally.against);
			next.abstain = String(found.tally.abstain);
		}
		next.status = found.status ?? "open";
		next.rationale = found.rationale ?? "";
		next.time = found.time ?? "";
		next.weightedVotes = found.weightedVotes ?? "";
		next.casting = found.casting ?? "";
		next.proposers = found.proposers.map((proposer) => ({
			value: proposer.person
				? `person:${proposer.person.personId}`
				: proposer.written,
			label: proposer.person?.name ?? proposer.written,
		}));
		filled = next;
		form = structuredClone(next);
	}

	// An edit of the block asks the server again; the answer of the latest request is the one shown.
	const asked = $derived(JSON.stringify({ protocolId, attributes }));
	let generation = 0;
	async function load(input: {
		protocolId: string;
		attributes: Record<string, unknown>;
	}) {
		const mine = ++generation;
		failed = false;
		try {
			const found = await actions.card(input);
			if (mine !== generation) return;
			card = found;
			fill(found);
		} catch {
			if (mine === generation) failed = true;
		}
	}
	$effect(() => {
		const input = JSON.parse(asked);
		untrack(() => void load(input));
	});

	async function write(run: () => Promise<unknown>) {
		busy = true;
		refused = "";
		try {
			await run();
			await load(JSON.parse(asked));
		} catch (thrown) {
			refused = refusalText(thrown, m.write_refused());
		} finally {
			busy = false;
		}
	}

	function record(event: SubmitEvent) {
		event.preventDefault();
		const votes = `${form.for || "0"}/${form.against || "0"}/${form.abstain || "0"}`;
		const changedVotes =
			form.for !== filled.for ||
			form.against !== filled.against ||
			form.abstain !== filled.abstain;
		const values = (list: ComboboxOption[]) => list.map((entry) => entry.value);
		const proposers = values($state.snapshot(form.proposers));
		// An emptied field removes its value from the block.
		const optional = (key: "time" | "weightedVotes" | "rationale") =>
			form[key] === filled[key] ? {} : { [key]: form[key].trim() || null };
		// A rationale goes with its status, so another status needs it again, and an open motion has none.
		const rationaleChange = () => {
			if (form.status === "open") return {};
			const rationale = form.rationale.trim();
			return form.status !== filled.status && rationale !== ""
				? { rationale }
				: optional("rationale");
		};
		void write(() =>
			actions.record({
				protocolId,
				id: id!,
				...(changedVotes ? { votes } : {}),
				...optional("time"),
				...optional("weightedVotes"),
				...rationaleChange(),
				...(form.casting === filled.casting
					? {}
					: { casting: (form.casting || null) as Casting | null }),
				...(form.status === filled.status
					? {}
					: { status: form.status as "open" }),
				...(JSON.stringify(proposers) ===
				JSON.stringify(values(filled.proposers))
					? {}
					: { proposers }),
			}),
		);
	}
</script>

<section
	class="space-y-1 rounded border border-border p-2 text-sm"
	aria-label={title}
>
	<p class="flex flex-wrap items-center gap-2">
		<strong>
			{#if id}
				<A standalone href={`/x/builtin/motions/${id}`}>{title}</A>
			{:else}
				{title}
			{/if}
		</strong>
		{#if card}
			<Badge color={statusColour(card.status)}>
				{statusLabel(card.status)}
			</Badge>
		{/if}
	</p>
	{#if card?.rationale}
		<p>{m.rationale({ text: card.rationale })}</p>
	{/if}
	{#if body.trim()}
		<p class="whitespace-pre-wrap">{body}</p>
	{/if}
	<noscript><p>{m.noscript()}</p></noscript>
	{#if failed}
		<Alert kind="danger">{m.failed()}</Alert>
	{:else if card === undefined}
		<P role="status">{m.loading()}</P>
	{:else}
		<Proposers proposers={card.proposers} />
		{#if !card.people && card.proposers.length > 0}
			<p>{m.enable_people()}</p>
		{/if}
		{#if card.category}
			<CategoryLine category={card.category} />
		{/if}
		{#if card.votes}
			<VoteBar votes={card.votes} tally={card.tally} />
		{/if}
		{#if card.weightedTally}
			<p>
				{m.votes_weighted({
					votes: votesText(
						`${card.weightedTally.for}/${card.weightedTally.against}/${card.weightedTally.abstain}`,
					),
				})}
			</p>
		{/if}
		{#if card.status === undefined && card.outcome}
			{#if card.outcome.status}
				<p class="flex flex-wrap items-center gap-2">
					<span>
						{m.proposed_outcome({ status: statusLabel(card.outcome.status) })}
					</span>
					{#if id && !card.locked}
						<Button
							type="button"
							disabled={busy}
							onclick={() =>
								write(() => actions.apply({ protocolId, id: id! }))}
						>
							{m.apply()}
						</Button>
					{/if}
				</p>
				{#if "belowQuorum" in card.outcome}
					<Alert kind="warning">{m.below_quorum()}</Alert>
				{/if}
				{#if "note" in card.outcome}
					<p>{m.rationale({ text: card.outcome.note! })}</p>
				{/if}
			{:else if "custom" in card.outcome}
				<p>{card.outcome.note ?? m.outcome_open()}</p>
			{:else}
				<p>{reasonText(card.outcome.reason)}</p>
			{/if}
		{/if}
		{#if refused}
			<Alert kind="danger">{refused}</Alert>
		{/if}
		{#if !id}
			<p>{m.number_at_save()}</p>
		{:else if !card.locked}
			<Details>
				{#snippet summary()}{m.record_vote()}{/snippet}
				<form class="space-y-2" onsubmit={record}>
					<div class="flex flex-wrap items-end gap-2">
						<Field
							label={m.votes_for()}
							hint={card.majorityPlaceholder
								? m.majority_hint({ letter: PLACEHOLDER })
								: undefined}
						>
							<Input
								bind:value={form.for}
								pattern={card.majorityPlaceholder ? "M|[0-9]+" : "[0-9]+"}
								class="w-20"
							/>
						</Field>
						<Field label={m.votes_against()}>
							<Input bind:value={form.against} pattern="[0-9]+" class="w-20" />
						</Field>
						<Field label={m.votes_abstain()}>
							<Input bind:value={form.abstain} pattern="[0-9]+" class="w-20" />
						</Field>
						<Field label={m.status_label()}>
							<Select bind:value={form.status}>
								<option value="open">{m.status_undecided()}</option>
								<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the statuses are fixed -->
								{#each STATUSES as status (status)}
									<option value={status}>{statusLabel(status)}</option>
								{/each}
								<!-- v8 ignore stop -->
							</Select>
						</Field>
					</div>
					<div class="flex flex-wrap items-end gap-2">
						<Field label={m.vote_time()} hint={m.vote_time_hint()}>
							<Input
								bind:value={form.time}
								pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
								inputmode="numeric"
								class="w-20"
							/>
						</Field>
						{#if card.weighted || form.weightedVotes}
							<Field label={m.weighted_votes()} hint={m.weighted_votes_hint()}>
								<Input
									bind:value={form.weightedVotes}
									pattern="(M|[0-9]+)/(M|[0-9]+)/(M|[0-9]+)"
									class="w-32"
								/>
							</Field>
						{/if}
						{#if card.castingVote || form.casting}
							<Field label={m.casting_label()}>
								<Select bind:value={form.casting}>
									<option value="">{m.casting_none()}</option>
									<!-- v8 ignore start -- generated fallbacks of interpolated names and values: the sides are fixed -->
									{#each CASTING as side (side)}
										<option value={side}>
											{side === "for" ? m.votes_for() : m.votes_against()}
										</option>
									{/each}
									<!-- v8 ignore stop -->
								</Select>
							</Field>
						{/if}
					</div>
					{#if form.status !== "open"}
						<Field label={m.rationale_label()} hint={m.rationale_hint()}>
							<Input bind:value={form.rationale} maxlength={RATIONALE_MAX} />
						</Field>
					{/if}
					{#if PersonPicker && card.people}
						<Field label={m.proposers_label()}>
							<PersonPicker
								multiple
								bind:selected={form.proposers}
								{...card.proposerGroup ? { groupId: card.proposerGroup } : {}}
							/>
						</Field>
					{/if}
					<Button type="submit" disabled={busy}>{m.save()}</Button>
				</form>
			</Details>
		{/if}
		<Slot
			name="builtin:motions/motion.card"
			props={{ protocolId, ...(id === undefined ? {} : { motionId: id }) }}
		/>
	{/if}
</section>
