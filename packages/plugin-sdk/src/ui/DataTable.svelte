<!--
	A table of records: typed `columns` over `rows`, each row identified by `key`. `caption` names
	the table. Sortable headers are real links from `sortHref(column, direction)` (the server
	sorts), so sorting works without JavaScript; `sort` tells which column is sorted. With
	`selection`, every row has a checkbox named `selection.name` with the row's key as value, so a
	surrounding form sends the selection, also without JavaScript; bind `selected` to the keys.
	The select-all checkbox needs JavaScript and is hidden without it. `empty` shows when there are
	no rows, `footer` sits below the table (e.g. `Pagination`). Wide tables scroll sideways.
-->
<script lang="ts" generics="Row">
	import { onMount, type Snippet } from "svelte";
	import selectAllLabel from "virtual:i18n/m/ui_data_table_select_all";
	import Icon from "./Icon.svelte";
	import type {
		DataTableColumn,
		DataTableSelection,
		SortDirection,
	} from "./layout.ts";
	import { focusRing } from "./styles.ts";
	import { cn } from "./utils.ts";

	type Props = {
		/** The table's name, from a message. */
		caption: string;
		columns: readonly DataTableColumn<Row>[];
		rows: readonly Row[];
		key: (row: Row) => string;
		sort?: { column: string; direction: SortDirection };
		/** The resolved URL that shows the rows sorted by `column` in `direction`. */
		sortHref?: (column: string, direction: SortDirection) => string;
		selection?: DataTableSelection<Row>;
		selected?: string[];
		empty?: Snippet;
		footer?: Snippet;
		class?: string;
	};
	let {
		caption,
		columns,
		rows,
		key,
		sort,
		sortHref,
		selection,
		selected = $bindable([]),
		empty,
		footer,
		class: className,
	}: Props = $props();
	const id = $props.id();
	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});

	const keys = $derived(rows.map(key));
	const allSelected = $derived(
		keys.length > 0 && keys.every((k) => selected.includes(k)),
	);
	const someSelected = $derived(
		!allSelected && keys.some((k) => selected.includes(k)),
	);
	const width = $derived(columns.length + (selection ? 1 : 0));

	function direction(column: string): SortDirection | undefined {
		return sort?.column === column ? sort.direction : undefined;
	}

	/** The sort a header link asks for: ascending first, then flipping. */
	function next(column: string): SortDirection {
		return direction(column) === "ascending" ? "descending" : "ascending";
	}

	function toggleAll() {
		selected = allSelected
			? selected.filter((k) => !keys.includes(k))
			: [...new Set([...selected, ...keys])];
	}

	function toggle(event: Event & { currentTarget: HTMLInputElement }) {
		const { value, checked } = event.currentTarget;
		selected = checked
			? [...selected, value]
			: selected.filter((k) => k !== value);
	}

	const cell = "px-2.5 py-1.5 align-middle";
	const checkbox = `size-4 cursor-pointer accent-primary-700 ${focusRing}`;
	const checkboxCell = `${cell} w-0 [&_label]:flex [&_label]:min-h-control [&_label]:min-w-control [&_label]:items-center [&_label]:justify-center pointer-coarse:[&_label]:min-h-touch pointer-coarse:[&_label]:min-w-touch`;
	const sortLink = `inline-flex min-h-control items-center gap-0.5 rounded-sm hover:underline pointer-coarse:min-h-touch ${focusRing}`;

	function alignment(column: DataTableColumn<Row>): string {
		return column.align === "end" ? "text-end" : "text-start";
	}

	function sortIcon(column: string) {
		const current = direction(column);
		return current === "ascending"
			? "chevronUp"
			: current === "descending"
				? "chevronDown"
				: "sortable";
	}
</script>

<div class={cn("flex flex-col gap-1", className)}>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users scroll a wide table) -->
	<div
		role="region"
		aria-labelledby={`${id}-caption`}
		tabindex="0"
		class={`overflow-x-auto rounded-sm ${focusRing}`}
	>
		<table class="w-full border-collapse text-sm text-fg">
			<caption id={`${id}-caption`} class="sr-only">{caption}</caption>
			<thead class="border-b-2 border-border">
				<tr>
					{#if selection}
						<td class={checkboxCell}>
							<label hidden={!mounted}>
								<input
									type="checkbox"
									class={checkbox}
									aria-label={selectAllLabel()}
									checked={allSelected}
									indeterminate={someSelected}
									disabled={keys.length === 0}
									onchange={toggleAll}
								/>
							</label>
						</td>
					{/if}
					{#each columns as column (column.id)}
						<th
							scope="col"
							aria-sort={direction(column.id)}
							class={`${cell} font-semibold whitespace-nowrap ${alignment(column)}`}
						>
							{#if column.sortable && sortHref}
								<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- `sortHref` returns resolved URLs -->
								<a href={sortHref(column.id, next(column.id))} class={sortLink}>
									<span>{column.header}</span>
									<Icon name={sortIcon(column.id)} class="text-muted" />
								</a>
							{:else}
								{column.header}
							{/if}
						</th>
					{/each}
				</tr>
			</thead>
			<tbody>
				{#each rows as row (key(row))}
					{const rowKey = $derived(key(row))}
					<tr
						class={[
							"border-b border-border",
							selected.includes(rowKey) &&
								"bg-primary-50 dark:bg-primary-900/40",
						]}
					>
						{#if selection}
							<td class={checkboxCell}>
								<label>
									<input
										type="checkbox"
										class={checkbox}
										name={selection.name}
										value={rowKey}
										aria-label={selection.rowLabel(row)}
										checked={selected.includes(rowKey)}
										onchange={toggle}
									/>
								</label>
							</td>
						{/if}
						{#each columns as column (column.id)}
							{#if column.rowHeader}
								<th
									scope="row"
									class={`${cell} font-medium ${alignment(column)}`}
								>
									{@render column.cell(row)}
								</th>
							{:else}
								<td class={`${cell} ${alignment(column)}`}>
									{@render column.cell(row)}
								</td>
							{/if}
						{/each}
					</tr>
				{:else}
					{#if empty}
						<tr>
							<td colspan={width} class="p-1">{@render empty()}</td>
						</tr>
					{/if}
				{/each}
			</tbody>
		</table>
	</div>
	{#if footer}<div>{@render footer()}</div>{/if}
</div>
