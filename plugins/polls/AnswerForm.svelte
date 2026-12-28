<!-- Where somebody answers a poll that is not anonymous, or changes their answer. Needs JavaScript. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Checkbox,
		Field,
		Input,
		P,
		Radio,
	} from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import type { PollView } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import {
		answerProblem,
		answerText,
		failureText,
		optionText,
	} from "./labels.ts";
	import { ANSWERS, type Answer, type Answers, NAME_MAX } from "./types.ts";

	type Props = {
		view: PollView;
		who: { id: string } | { token: string };
		/** Shows how things are now; `token` is the link that somebody who came through the shared one got. */
		reload: (token?: string) => Promise<void>;
	};
	const { view, who, reload }: Props = $props();

	const actions = usePluginActions("tingbok:polls");
	const uid = $props.id();
	const given = untrack(() => view.own ?? {});
	/** The answer for each date. */
	let answers = $state<Record<string, Answer | undefined>>({ ...given });
	/** The one answer to a question. */
	let single = $state(Object.keys(given)[0]);
	let name = $state("");
	let problem = $state("");
	let isSaved = $state(false);
	let busy = $state(false);

	const isOne = $derived(view.kind === "question" && !view.multiple);

	function entered(): Answers {
		if (isOne) return single === undefined ? {} : { [single]: "yes" };
		return Object.fromEntries(
			Object.entries(answers).filter(([, answer]) => answer !== undefined),
		) as Answers;
	}

	async function send(event: SubmitEvent) {
		event.preventDefault();
		problem = "";
		isSaved = false;
		busy = true;
		try {
			const own = entered();
			const answer = view.joining
				? await actions.join({
						token: (who as { token: string }).token,
						name,
						answers: own,
					})
				: { ...(await actions.answer({ ...who, answers: own })) };
			if (answer.problem !== undefined) {
				problem = answerProblem(answer.problem, view.kind);
				return;
			}
			isSaved = true;
			await reload("token" in answer ? answer.token : undefined);
		} catch (error) {
			problem = failureText(error);
		} finally {
			busy = false;
		}
	}
</script>

<form class="space-y-3" onsubmit={send} novalidate>
	{#if view.joining}
		<Field label={m.answer_name()} hint={m.answer_name_hint()} required>
			<Input bind:value={name} maxlength={NAME_MAX} autocomplete="name" />
		</Field>
	{/if}
	{#if view.kind === "dates"}
		{#each view.options as option (option.id)}
			<Field group label={optionText(option)}>
				<div class="flex flex-wrap gap-x-4">
					{#each ANSWERS as answer (answer)}
						<Radio
							name={`${uid}-${option.id}`}
							value={answer}
							bind:group={answers[option.id]}
						>
							{answerText(answer)}
						</Radio>
					{/each}
				</div>
			</Field>
		{/each}
	{:else}
		<Field group label={isOne ? m.answer_one() : m.answer_several()}>
			<div class="flex flex-col items-start">
				{#each view.options as option (option.id)}
					{#if isOne}
						<Radio name={uid} value={option.id} bind:group={single}>
							{optionText(option)}
						</Radio>
					{:else}
						<Checkbox
							bind:checked={
								() => answers[option.id] === "yes",
								(checked) => (answers[option.id] = checked ? "yes" : undefined)
							}
						>
							{optionText(option)}
						</Checkbox>
					{/if}
				{/each}
			</div>
		</Field>
	{/if}
	<Button type="submit" color="primary" disabled={busy}>
		{view.own === undefined ? m.answer_send() : m.answer_change()}
	</Button>
	<div role="status">
		{#if isSaved}
			<P>{m.answer_saved()}</P>
		{/if}
	</div>
	{#if problem !== ""}
		<Alert kind="danger"><p role="alert">{problem}</p></Alert>
	{/if}
</form>
