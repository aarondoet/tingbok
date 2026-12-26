<!--
	The voters of a named ballot, each with what they said. On the buttons of a voter, the keys 1, 2 and 3 choose an
	option and go on to the next voter. Votes that people cast themselves are only shown as such.
-->
<script lang="ts">
	import { Button } from "@tingbok/plugin-sdk/ui";
	import type { BallotView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { optionLabel } from "./labels.ts";
	import { type Option, OPTIONS } from "./model.ts";

	type Voters = NonNullable<BallotView["voters"]>;
	type Props = {
		voters: Voters;
		/** Stores what a voter said, or takes it back; false when it was refused. */
		onenter: (personId: string, option: Option | null) => Promise<boolean>;
	};
	const { voters, onenter }: Props = $props();

	/** What was chosen here and is not in `voters` yet. */
	let entered = $state<Record<string, Option | null>>({});
	let list = $state<HTMLElement>();

	const chosen = ({ personId, option }: Voters[number]) =>
		personId in entered ? entered[personId] : option;

	async function choose(voter: Voters[number], option: Option) {
		const { personId } = voter;
		entered[personId] = chosen(voter) === option ? null : option;
		await onenter(personId, entered[personId]!);
		// The list shows what is stored from now on, also after a refusal.
		delete entered[personId];
	}

	function onkeydown(event: KeyboardEvent, voter: Voters[number]) {
		if (event.ctrlKey || event.altKey || event.metaKey) return;
		const option = OPTIONS[Number(event.key) - 1];
		if (option === undefined) return;
		event.preventDefault();
		if (chosen(voter) !== option) void choose(voter, option);
		const rows = [...list!.querySelectorAll<HTMLElement>("[data-voter]")];
		const next =
			rows[rows.findIndex((row) => row.contains(document.activeElement)) + 1];
		next?.querySelector("button")?.focus();
	}
</script>

<p class="text-sm">{m.roll_call_keys()}</p>
<ul class="space-y-1" bind:this={list}>
	{#each voters as voter (voter.personId)}
		<li
			class="flex flex-wrap items-center justify-between gap-2 border-b border-border py-1"
		>
			<span>
				{voter.heads === 1
					? voter.name
					: m.voter_heads({ name: voter.name, heads: voter.heads })}
			</span>
			{#if voter.status === "voted"}
				<span class="text-sm">{m.status_voted()}</span>
			{:else}
				<span
					role="group"
					aria-label={voter.name}
					data-voter
					class="flex flex-wrap gap-1"
				>
					{#each OPTIONS as option (option)}
						<Button
							type="button"
							color={chosen(voter) === option ? "primary" : "secondary"}
							aria-pressed={chosen(voter) === option}
							onclick={() => choose(voter, option)}
							onkeydown={(event) => onkeydown(event, voter)}
						>
							{optionLabel(option)}
						</Button>
					{/each}
				</span>
			{/if}
		</li>
	{/each}
</ul>
