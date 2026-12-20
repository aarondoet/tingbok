<!-- The dashboard widget: the signed-in user's next open todos. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { A, P } from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { UNRESOLVED } from "./block.ts";
	import { m } from "./i18n.gen.js";
	import type { TodoDto } from "./server.ts";
	import TodoList from "./TodoList.svelte";

	const SHOWN = 5;

	const actions = usePluginActions("builtin:todos");
	let todos = $state.raw<readonly TodoDto[] | undefined>();
	let people = $state(true);
	let failed = $state(false);

	onMount(async () => {
		try {
			const answer = await actions.list({
				scope: "mine",
				status: [...UNRESOLVED],
			});
			people = answer.people;
			todos = answer.todos.slice(0, SHOWN);
		} catch {
			failed = true;
		}
	});
</script>

<!-- Without the people plugin there is no "mine". -->
{#if people}
	<section class="space-y-2" aria-labelledby="todos-widget-title">
		<h2 id="todos-widget-title" class="text-lg font-semibold">
			{m.widget_title()}
		</h2>
		<noscript><p class="text-sm">{m.noscript()}</p></noscript>
		{#if failed}
			<P role="status">{m.failed()}</P>
		{:else if todos === undefined}
			<P role="status">{m.loading()}</P>
		{:else}
			<TodoList
				{todos}
				empty={m.widget_empty()}
				label={m.widget_title()}
				compact
			/>
		{/if}
		<P><A standalone href="/x/builtin/todos">{m.widget_more()}</A></P>
	</section>
{/if}
