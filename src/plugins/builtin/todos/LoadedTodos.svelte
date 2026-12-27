<!-- A list that loads its todos itself, and again when what it asks for changes. Needs JavaScript. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Alert, P } from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import { m } from "./i18n.gen.js";
	import type { TodoDto } from "./server.ts";
	import TodoList from "./TodoList.svelte";

	const actions = usePluginActions("builtin:todos");
	type Query = Parameters<typeof actions.list>[0];

	const {
		query,
		label,
		empty,
		compact,
	}: { query: Query; label: string; empty: string; compact: boolean } =
		$props();

	let todos = $state.raw<readonly TodoDto[] | undefined>();
	let failed = $state(false);

	// The answer of the latest request is the one shown.
	let generation = 0;
	async function load(input: Query) {
		const mine = ++generation;
		failed = false;
		try {
			const found = await actions.list(input);
			if (mine === generation) todos = found.todos;
		} catch {
			if (mine === generation) failed = true;
		}
	}
	/** A new object with the same content is the same question. */
	const asked = $derived(JSON.stringify(query));
	$effect(() => {
		const input = JSON.parse(asked) as Query;
		untrack(() => void load(input));
	});
</script>

<noscript><p class="text-sm">{m.noscript()}</p></noscript>
{#if failed}
	<Alert kind="danger">{m.failed()}</Alert>
{:else if todos === undefined}
	<P role="status">{m.loading()}</P>
{:else}
	<TodoList {todos} {label} {empty} {compact} />
{/if}
