<!-- A `todos` block where a protocol is read: the todos its filter finds, for whoever reads it. -->
<script lang="ts">
	import type { BlockViewProps } from "@tingbok/plugin-sdk";
	import { Alert } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import type { TodosViewData } from "./server.ts";
	import TodoList from "./TodoList.svelte";

	const { data }: BlockViewProps<TodosViewData> = $props();
</script>

<div role="group" class="my-2 space-y-2" aria-label={m.block_label()}>
	<p class="text-sm font-medium">{m.block_label()}</p>
	{#if data.invalid}
		<Alert kind="warning">{m.block_invalid()}</Alert>
	{:else}
		<TodoList
			todos={data.todos}
			empty={m.block_empty()}
			label={m.block_label()}
			compact
			linked={data.linked}
			history={false}
		/>
	{/if}
</div>
