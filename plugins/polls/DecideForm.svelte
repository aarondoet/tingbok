<!-- Where the organiser chooses the date and what becomes of it. Needs JavaScript. -->
<script lang="ts">
	import { usePlugin, usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		Field,
		Heading,
		P,
		Radio,
		requestConfirmation,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount, untrack } from "svelte";
	import type { PollView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { decideProblem, failureText, optionText } from "./labels.ts";
	import { best } from "./rules.ts";
	import type { Target } from "./types.ts";

	type Props = { view: PollView; reload: () => Promise<void> };
	const { view, reload }: Props = $props();

	const actions = usePluginActions("tingbok:polls");
	const CalendarPicker = usePlugin("builtin:calendar")?.CalendarPicker;
	const uid = $props.id();
	type Targets = Awaited<ReturnType<typeof actions.targets>>;

	let targets = $state.raw<Targets>();
	/** The date that suits most, until the organiser chooses another one. */
	let option = $state(
		untrack(() => best(view.counts!)[0] ?? view.options[0]!.id),
	);
	let as = $state<Target>("note");
	let typeId = $state("");
	let calendarId = $state("");
	let problem = $state("");
	let busy = $state(false);

	onMount(async () => {
		try {
			targets = await actions.targets({});
			typeId = targets.types[0]?.value ?? "";
		} catch (error) {
			problem = failureText(error);
		}
	});

	async function decide(event: SubmitEvent) {
		event.preventDefault();
		problem = "";
		const date = optionText(view.options.find(({ id }) => id === option)!);
		if (!(await requestConfirmation(confirmDate, date))) return;
		busy = true;
		try {
			const answer = await actions.decide({
				id: view.id,
				option,
				as,
				...(as === "meeting" ? { typeId } : {}),
				...(as === "event" && calendarId !== "" ? { calendarId } : {}),
			});
			if (answer.problem !== undefined) problem = decideProblem(answer.problem);
			else await reload();
		} catch (error) {
			problem = failureText(error);
		} finally {
			busy = false;
		}
	}
</script>

{#snippet confirmDate({
	confirm,
	abort,
	data: date,
}: Parameters<ConfirmationSnippet<string>>[0])}
	<ConfirmDialog
		title={m.decide_title()}
		confirmLabel={m.decide()}
		onconfirm={confirm}
		onabort={abort}
	>
		<P>{m.decide_text({ date })}</P>
	</ConfirmDialog>
{/snippet}

<section class="space-y-3" aria-labelledby="polls-decide">
	<Heading level={2} id="polls-decide">{m.decide_heading()}</Heading>
	{#if targets !== undefined}
		<form class="space-y-3" onsubmit={decide} novalidate>
			<Field label={m.decide_option()}>
				<Select bind:value={option}>
					{#each view.options as entry (entry.id)}
						<option {...{ value: entry.id }}>{optionText(entry)}</option>
					{/each}
				</Select>
			</Field>
			<Field group label={m.decide_as()}>
				<div class="flex flex-col items-start">
					{#if targets.types.length > 0}
						<Radio name={uid} value="meeting" bind:group={as}>
							{m.decide_meeting()}
						</Radio>
					{/if}
					{#if targets.calendar && CalendarPicker !== undefined}
						<Radio name={uid} value="event" bind:group={as}>
							{m.decide_event()}
						</Radio>
					{/if}
					<Radio name={uid} value="note" bind:group={as}>
						{m.decide_note()}
					</Radio>
				</div>
			</Field>
			{#if as === "meeting"}
				<Field label={m.decide_type()} hint={m.decide_meeting_hint()}>
					<Select bind:value={typeId}>
						{#each targets.types as type (type.value)}
							<option {...{ value: type.value }}>{type.label}</option>
						{/each}
					</Select>
				</Field>
			{:else if as === "event" && CalendarPicker !== undefined}
				<CalendarPicker
					bind:value={calendarId}
					writable
					label={m.decide_calendar()}
				/>
				<P>{m.decide_event_hint()}</P>
			{/if}
			{#if !targets.mail}
				<Alert kind="warning">{m.decide_no_mail()}</Alert>
			{/if}
			<Button type="submit" color="primary" disabled={busy}>
				{m.decide()}
			</Button>
		</form>
	{/if}
	{#if problem !== ""}
		<Alert kind="danger"><p role="alert">{problem}</p></Alert>
	{/if}
</section>
