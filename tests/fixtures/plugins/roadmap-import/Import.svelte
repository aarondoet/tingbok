<!-- Chooses a meeting type and the files of one meeting, and links to the protocol they became. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		A,
		Alert,
		Button,
		Field,
		Heading,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";

	type Answer =
		{ path: string; created: boolean } | { problem: "no-minutes" | "no-date" };

	const actions = usePluginActions("roadmap:import");
	let targets = $state.raw<{ id: string; name: string }[]>([]);
	let typeId = $state("");
	let files = $state<FileList>();
	let answer = $state<Answer | { failed: true }>();

	onMount(async () => {
		targets = await actions.targets({});
		typeId = targets[0]?.id ?? "";
	});

	async function send(event: SubmitEvent) {
		event.preventDefault();
		const body = new FormData();
		for (const file of files ?? []) body.append("files", file);
		const response = await fetch(
			`/api/v1/plugins/roadmap/import/types/${typeId}`,
			{ method: "POST", body },
		);
		answer = response.ok
			? ((await response.json()) as Answer)
			: { failed: true };
	}
</script>

<Heading level={1}>{m.title()}</Heading>
<P>{m.description()}</P>
<form class="grid max-w-xl gap-3" onsubmit={send}>
	<Field label={m.type()}>
		<Select bind:value={typeId}>
			{#each targets as { id, name } (id)}
				<option value={id}>{name}</option>
			{/each}
		</Select>
	</Field>
	<label class="grid gap-1 text-sm">
		<span class="font-medium">{m.files()}</span>
		<input
			type="file"
			multiple
			bind:files
			class="min-h-control pointer-coarse:min-h-touch"
		/>
	</label>
	<div><Button type="submit">{m.send()}</Button></div>
</form>
<div role="status">
	{#if answer === undefined}
		<!-- Nothing was sent yet. -->
	{:else if "path" in answer}
		<Alert kind="success">
			{answer.created ? m.imported() : m.known()}
			<A href={answer.path}>{m.open()}</A>
		</Alert>
	{:else if "problem" in answer}
		<Alert kind="warning">
			{answer.problem === "no-date" ? m.no_date() : m.no_minutes()}
		</Alert>
	{:else}
		<Alert kind="danger">{m.failed()}</Alert>
	{/if}
</div>
