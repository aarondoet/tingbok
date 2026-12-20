<!--
	Gallery: protocols sorted by date with selectable rows and pagination below, and an empty
	table.
-->
<script lang="ts">
	import A from "./A.svelte";
	import DataTable from "./DataTable.svelte";
	import EmptyState from "./EmptyState.svelte";
	import type { DataTableColumn, SortDirection } from "./layout.ts";
	import Pagination from "./Pagination.svelte";

	type Protocol = { id: string; title: string; date: string; items: number };
	const rows: Protocol[] = [
		{ id: "p1", title: "Board meeting", date: "2026-12-24", items: 12 },
		{ id: "p2", title: "General assembly", date: "2026-11-05", items: 7 },
		{ id: "p3", title: "Budget committee", date: "2026-10-01", items: 3 },
	];
	const columns: DataTableColumn<Protocol>[] = [
		{
			id: "title",
			header: "Title",
			cell: title,
			rowHeader: true,
			sortable: true,
		},
		{ id: "date", header: "Date", cell: date, sortable: true },
		{ id: "items", header: "Items", cell: items, align: "end" },
	];
	let selected = $state<string[]>(["p2"]);
	const sortHref = (column: string, direction: SortDirection) =>
		`?sort=${column}&dir=${direction}`;
	const rowLabel = (row: Protocol) => `Select ${row.title}`;
	const key = (row: Protocol) => row.id;
	const href = (page: number) => `?page=${page}`;
</script>

{#snippet title(row: Protocol)}<A standalone href={`#${row.id}`}>
		{row.title}
	</A>{/snippet}
{#snippet date(row: Protocol)}{row.date}{/snippet}
{#snippet items(row: Protocol)}{row.items}{/snippet}

<div class="flex flex-col gap-4">
	<DataTable
		caption="Protocols"
		{columns}
		{rows}
		{key}
		sort={{ column: "date", direction: "descending" }}
		{sortHref}
		selection={{ name: "protocol", rowLabel }}
		bind:selected
	>
		{#snippet footer()}<Pagination
				page={1}
				pages={4}
				{href}
				label="Protocol pages"
			/>{/snippet}
	</DataTable>
	<DataTable
		caption="Archived protocols"
		{columns}
		rows={[]}
		{key}
		selection={{ name: "archived", rowLabel }}
	>
		{#snippet empty()}<EmptyState
				title="No archived protocols"
				level={3}
			/>{/snippet}
	</DataTable>
</div>
