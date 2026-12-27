<!-- One todo by its number, for another plugin's page (`TodoRow` of the client exports). Needs JavaScript. -->
<script lang="ts">
	import { m } from "./i18n.gen.js";
	import LoadedTodos from "./LoadedTodos.svelte";

	const { id, compact = false }: { id: string; compact?: boolean } = $props();
</script>

<LoadedTodos
	query={{ scope: "all", id }}
	label={`${m.page_todo_title()} ${id}`}
	empty={m.detail_missing()}
	{compact}
/>
