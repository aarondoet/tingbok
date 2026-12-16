<!-- A `todos` block: the todos of earlier protocols that match its filter. Needs JavaScript. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, P } from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import { m } from "./i18n.gen.js";
	import TodoList from "./TodoList.svelte";

	const {
		protocolId,
		attributes,
	}: {
		lang?: string;
		source?: string;
		body?: string;
		protocolId: string;
		attributes: Readonly<Record<string, unknown>>;
	} = $props();

	const actions = usePluginActions("builtin:todos");
	type Answer = Awaited<ReturnType<typeof actions.query>>;

	let answer = $state.raw<Answer | undefined>();
	let failed = $state(false);

	// What the list depends on; an edit of the block asks the server again.
	const asked = $derived(JSON.stringify({ protocolId, attributes }));
	// The answer of the latest request is the one shown.
	let generation = 0;
	async function load(input: {
		protocolId: string;
		attributes: Record<string, unknown>;
	}) {
		const mine = ++generation;
		failed = false;
		try {
			const found = await actions.query(input);
			if (mine === generation) answer = found;
		} catch {
			if (mine === generation) failed = true;
		}
	}
	$effect(() => {
		const input = JSON.parse(asked);
		untrack(() => void load(input));
	});
</script>

<section class="space-y-2" aria-label={m.block_label()}>
	<p class="text-sm font-medium">{m.block_label()}</p>
	<noscript><p class="text-sm">{m.noscript()}</p></noscript>
	{#if failed}
		<Alert kind="danger">{m.failed()}</Alert>
	{:else if answer === undefined}
		<P role="status">{m.loading()}</P>
	{:else if answer.invalid}
		<Alert kind="warning">{m.block_invalid()}</Alert>
	{:else}
		{#if answer.assigneeIgnored}
			<Alert kind="info">{m.block_ignored()}</Alert>
		{/if}
		<TodoList
			todos={answer.todos}
			empty={m.block_empty()}
			label={m.block_label()}
			compact
		/>
	{/if}
</section>
