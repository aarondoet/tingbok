<!-- Test harness: a selectable table inside a form, with the bound selection shown. -->
<script lang="ts">
	import DataTable from "../../../packages/plugin-sdk/src/ui/DataTable.svelte";
	import type { DataTableColumn } from "../../../packages/plugin-sdk/src/ui/layout.ts";

	type Row = { id: string; name: string };
	const { rows }: { rows: Row[] } = $props();
	const columns: DataTableColumn<Row>[] = [
		{ id: "name", header: "Name", cell: name },
	];
	let selected = $state<string[]>([]);
	const key = (row: Row) => row.id;
	const rowLabel = (row: Row) => `Select ${row.name}`;
</script>

{#snippet name(row: Row)}{row.name}{/snippet}

<form aria-label="Rows">
	<DataTable
		caption="People"
		{columns}
		{rows}
		{key}
		selection={{ name: "person", rowLabel }}
		bind:selected
	/>
</form>
<output>{selected.join(",")}</output>
