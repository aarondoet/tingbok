<!-- A list of todos as every place of the plugin shows it. Another plugin may replace it as a whole. -->
<script lang="ts">
	import { Replaceable } from "@tingbok/plugin-sdk/client";
	import type { TodoDto } from "./server.ts";
	import TodoItems from "./TodoItems.svelte";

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
		/** Whether the reader may open the pages of the todos. */
		linked?: boolean;
		/** Whether to offer controls that need JavaScript: the history, the status menu, other plugins' actions. */
		history?: boolean;
	} = $props();
</script>

<Replaceable
	key="builtin:todos/TodoList"
	component={TodoItems}
	props={{ todos, empty, label, compact, linked, history }}
/>
