<!-- The todos of a list, or the sentence that says there are none. Another plugin may replace each row. -->
<script lang="ts">
	import { Replaceable } from "@tingbok/plugin-sdk/client";
	import { P } from "@tingbok/plugin-sdk/ui";
	import type { TodoDto } from "./server.ts";
	import TodoItem from "./TodoItem.svelte";

	const {
		todos,
		empty,
		label,
		compact,
		linked,
		history,
	}: {
		todos: readonly TodoDto[];
		empty: string;
		/** The list's accessible name. */
		label: string;
		compact: boolean;
		linked: boolean;
		history: boolean;
	} = $props();
</script>

{#if todos.length === 0}
	<P>{empty}</P>
{:else}
	<ul class="space-y-2" aria-label={label}>
		{#each todos as todo (todo.id)}
			<Replaceable
				key="builtin:todos/TodoRow"
				component={TodoItem}
				props={{ todo, compact, linked, history }}
			/>
		{/each}
	</ul>
{/if}
