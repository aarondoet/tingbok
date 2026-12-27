<!--
	The todos that match a filter, for another plugin's page (`TodoList` of the client exports): what whoever is
	signed in may see. Needs JavaScript.
-->
<script lang="ts">
	import type { TodoStatus } from "./block.ts";
	import { m } from "./i18n.gen.js";
	import LoadedTodos from "./LoadedTodos.svelte";

	const {
		label,
		status,
		assignee,
		tag,
		typeId,
		mine = false,
		compact = false,
	}: {
		label: string;
		status?: TodoStatus[];
		assignee?: string;
		tag?: string;
		typeId?: string;
		mine?: boolean;
		compact?: boolean;
	} = $props();
</script>

<LoadedTodos
	query={{ scope: mine ? "mine" : "all", status, assignee, tag, typeId }}
	{label}
	empty={m.list_empty()}
	{compact}
/>
