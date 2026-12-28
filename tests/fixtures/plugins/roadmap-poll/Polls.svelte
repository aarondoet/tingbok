<!-- Opens a poll about the date of a meeting, takes the votes and ends it. -->
<script lang="ts">
	import { usePlugin, usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		A,
		Button,
		Field,
		Heading,
		Input,
		Select,
		Textarea,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import type { BallotsClient } from "./ballots.ts";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("roadmap:poll");
	const VoteBox = (usePlugin("tingbok:ballots") as BallotsClient | undefined)
		?.VoteBox;

	type Answer<Name extends "targets" | "list"> = Awaited<
		ReturnType<(typeof actions)[Name]>
	>;
	let targets = $state.raw<Answer<"targets">>([]);
	let polls = $state.raw<Answer<"list">>([]);
	let typeId = $state("");
	let question = $state("");
	let dates = $state("");

	const reload = async () => {
		polls = await actions.list({});
	};
	onMount(async () => {
		targets = await actions.targets({});
		typeId = targets[0]?.id ?? "";
		await reload();
	});
	async function open(event: SubmitEvent) {
		event.preventDefault();
		await actions.open({
			typeId,
			question,
			dates: dates.split(/\s+/).filter((date) => date !== ""),
		});
		await reload();
	}
</script>

<Heading level={1}>{m.title()}</Heading>
<form class="grid max-w-xl gap-3" onsubmit={open}>
	<Field label={m.type()}>
		<Select bind:value={typeId}>
			{#each targets as { id, name } (id)}
				<option value={id}>{name}</option>
			{/each}
		</Select>
	</Field>
	<Field label={m.question()}><Input bind:value={question} required /></Field>
	<Field label={m.dates()} hint={m.dates_hint()}>
		<Textarea bind:value={dates} required />
	</Field>
	<div><Button type="submit">{m.open()}</Button></div>
</form>
{#each polls as { pollId, question, ballot, path } (pollId)}
	<article
		aria-labelledby="poll-{pollId}"
		class="grid justify-items-start gap-2"
	>
		<Heading level={2} id="poll-{pollId}">{question}</Heading>
		{#if path !== undefined}
			<A standalone href={path}>{m.protocol()}</A>
		{:else}
			{#if ballot && VoteBox}
				<VoteBox
					{ballot}
					subject={question}
					vote={(option: string) => actions.vote({ pollId, option })}
					onvoted={reload}
				/>
			{/if}
			<Button
				color="secondary"
				onclick={async () => {
					await actions.close({ pollId });
					await reload();
				}}
			>
				{m.close()}
			</Button>
		{/if}
	</article>
{/each}
