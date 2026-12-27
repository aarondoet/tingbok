<!-- A list of todos, or the sentence that says there are none. -->
<script lang="ts">
	import { P } from "@tingbok/plugin-sdk/ui";
	import type { TodoDto } from "./server.ts";
	import TodoItem from "./TodoItem.svelte";

	const {
		todos,
		empty,
		label,
		compact = false,
		linked = true,
		history = true,
	}: {
		todos: readonly TodoDto[];
		empty: string;
		/** The list's accessible name. */
		label: string;
		compact?: boolean;
		linked?: boolean;
		history?: boolean;
	} = $props();
</script>

{#if todos.length === 0}
	<P>{empty}</P>
{:else}
	<ul class="space-y-2" aria-label={label}>
		{#each todos as todo (todo.id)}
			<TodoItem {todo} {compact} {linked} {history} />
		{/each}
	</ul>
{/if}
