<!-- Opens a vote: on which motion, how, and who may vote according to the attendance right now. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Badge,
		Button,
		Details,
		Field,
		Heading,
		P,
		Radio,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import type { OpenProblem, Prepared } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { modeHint, modeLabel, problemText } from "./labels.ts";
	import { type Mode, MODES } from "./model.ts";

	type Props = {
		protocolId: string;
		/** The motion the form starts with. */
		motionId: string | undefined;
		/** Changes when the motions have to be asked for again. */
		version: string;
		onopened: () => Promise<void>;
	};
	const { protocolId, motionId, version, onopened }: Props = $props();

	const uid = $props.id();
	const actions = usePluginActions("tingbok:ballots");
	let prepared = $state.raw<Prepared>({
		locked: false,
		motions: [],
		voters: [],
	});
	let isPrepared = $state(false);
	let motion = $state("");
	let mode = $state<Mode>("counts");
	let problem = $state<OpenProblem | "failed">();
	let busy = $state(false);

	const motions = $derived(prepared.motions.filter((entry) => !entry.decided));
	const voters = $derived(
		motions.find((entry) => entry.motionId === motion)?.voters ??
			prepared.voters,
	);
	const heads = $derived(voters.reduce((sum, voter) => sum + voter.heads, 0));

	async function prepare() {
		try {
			prepared = await actions.prepare({ protocol: protocolId });
			isPrepared = true;
			const known = (id: string | undefined) =>
				motions.some((entry) => entry.motionId === id);
			if (!known(motion)) {
				motion = known(motionId) ? motionId! : (motions[0]?.motionId ?? "");
			}
		} catch {
			problem = "failed";
		}
	}
	$effect(() => {
		void version;
		untrack(() => void prepare());
	});

	async function open(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		problem = undefined;
		try {
			const answer = await actions.open({ protocol: protocolId, motion, mode });
			problem = answer.problem;
			await onopened();
			// The attendance may have changed since the form was filled.
			if (problem !== undefined) await prepare();
		} catch {
			problem = "failed";
		} finally {
			busy = false;
		}
	}

	/** The start of a motion's text, for the list. */
	const excerpt = (text: string) =>
		text.length > 80 ? `${text.slice(0, 80)}…` : text;
</script>

<section
	class="space-y-3 rounded border border-border p-3"
	aria-labelledby={`${uid}-title`}
>
	<Heading level={2} id={`${uid}-title`}>{m.new_vote()}</Heading>
	{#if problem !== undefined}
		<Alert kind="danger">
			{problem === "failed" ? m.change_failed() : problemText(problem)}
		</Alert>
	{/if}
	{#if isPrepared}
		{#if motions.length === 0}
			<P>{m.no_motions()}</P>
		{:else}
			<form class="space-y-3" onsubmit={open}>
				<Field label={m.motion()}>
					<Select bind:value={motion}>
						<!-- v8 ignore start -- the fallback and update check the compiler adds to each option: the motions come typed from the server -->
						{#each motions as entry (entry.motionId)}
							<option value={entry.motionId}>
								{entry.voted
									? m.motion_voted({
											id: entry.motionId,
											text: excerpt(entry.body),
										})
									: m.motion_choice({
											id: entry.motionId,
											text: excerpt(entry.body),
										})}
							</option>
						{/each}
						<!-- v8 ignore stop -->
					</Select>
				</Field>
				<Field label={m.how()} group>
					{#each MODES as entry (entry)}
						<div>
							<Radio name="mode" value={entry} bind:group={mode}>
								{modeLabel(entry)}
							</Radio>
							<p class="pl-6 text-sm">{modeHint(entry)}</p>
						</div>
					{/each}
				</Field>
				{#if voters.length === 0}
					<Alert kind="warning">{m.no_attendance()}</Alert>
				{:else}
					<Details>
						{#snippet summary()}{m.voters({ heads })}{/snippet}
						<ul class="text-sm">
							{#each voters as voter (voter.personId)}
								<li>
									{voter.heads === 1
										? voter.name
										: m.voter_heads({ name: voter.name, heads: voter.heads })}
									{#if !voter.hasAccount}<Badge>{m.no_account()}</Badge>{/if}
								</li>
							{/each}
						</ul>
						<P>{m.voters_fixed()}</P>
					</Details>
				{/if}
				<Button type="submit" disabled={busy}>{m.open_vote()}</Button>
			</form>
		{/if}
	{/if}
</section>
