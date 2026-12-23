<!--
	The CSV import and export of the People and the Groups page. Choosing a file only checks it and shows
	what each row would do; the import is a second step. The file is decoded here and read on the server.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Badge,
		Button,
		DataTable,
		Heading,
		toast,
	} from "@tingbok/plugin-sdk/ui";
	import { decodeCsv, MAX_CSV_BYTES } from "./csv-decode.ts";
	import type { CsvFile, RowReport, RowStatus } from "./csv-import.ts";
	import {
		type CsvFailureCode,
		detailsText,
		fileErrorText,
		statusText,
	} from "./csv-text.ts";
	import { m } from "./i18n.gen.js";

	type Props = {
		file: CsvFile;
		/** Runs after an import that changed something, to load the page's list again. */
		onimported: () => unknown;
	};
	const { file, onimported }: Props = $props();

	const actions = usePluginActions("builtin:people");
	type Answer = Awaited<ReturnType<typeof actions.previewCsv>>;
	type Report = Extract<Answer, { ok: true }>["value"];

	/** The most rows the table shows; the ones with errors come first. */
	const SHOWN = 200;

	let name = $state("");
	let text = $state("");
	let report = $state<Report | undefined>();
	let done = $state(false);
	let busy = $state(false);
	let failure = $state<string | undefined>();

	// These are read only while there is a report.
	const count = (status: RowStatus) =>
		report!.rows.filter((row) => row.status === status).length;
	const importable = $derived(count("create") + count("update"));
	const statuses: RowStatus[] = ["error", "create", "update", "skipped"];
	/** The rows worth a look: all but the ones that change nothing. */
	const notable = $derived(
		report!.rows
			.filter((row) => row.reason !== "unchanged")
			.toSorted(
				(a, b) => statuses.indexOf(a.status) - statuses.indexOf(b.status),
			),
	);

	function fail(code: CsvFailureCode, row?: number) {
		report = undefined;
		failure = fileErrorText(code, row);
	}

	/** Runs one step on the file and shows its report or why there is none. */
	async function step(call: () => Promise<Answer>): Promise<boolean> {
		busy = true;
		failure = undefined;
		try {
			const answer = await call();
			if (answer.ok) report = answer.value;
			else fail(answer.error, answer.row);
			return answer.ok;
		} catch {
			fail("failed");
			return false;
		} finally {
			busy = false;
		}
	}

	async function choose(
		event: Event & { currentTarget: HTMLInputElement },
	): Promise<void> {
		const input = event.currentTarget;
		const chosen = input.files?.[0];
		if (!chosen) return;
		discard();
		name = chosen.name;
		if (chosen.size > MAX_CSV_BYTES) fail("too-large");
		else {
			await step(async () => {
				text = decodeCsv(new Uint8Array(await chosen.arrayBuffer()));
				return actions.previewCsv({ file, text });
			});
		}
		// Choosing the same file again, after a correction, is a change only when the field is empty.
		input.value = "";
	}

	function discard() {
		report = undefined;
		failure = undefined;
		done = false;
	}

	async function run() {
		if (!(await step(() => actions.importCsv({ file, text })))) return;
		done = true;
		toast(m.csv_imported(), "success");
		await onimported();
	}

	async function download() {
		busy = true;
		failure = undefined;
		try {
			const content = await actions.exportCsv({ file });
			const url = URL.createObjectURL(
				new Blob([content], { type: "text/csv;charset=utf-8" }),
			);
			const link = document.createElement("a");
			link.href = url;
			link.download = `${file}.csv`;
			link.click();
			URL.revokeObjectURL(url);
		} catch {
			fail("failed");
		} finally {
			busy = false;
		}
	}

	const colors = {
		create: "success",
		update: "primary",
		skipped: "neutral",
		error: "danger",
	} as const;
</script>

<section class="my-3 flex flex-col gap-2" aria-labelledby="csv-panel">
	<Heading level={2} id="csv-panel">{m.csv_title()}</Heading>
	<div>
		<Button color="secondary" onclick={download} disabled={busy}>
			{file === "people" ? m.csv_export_people() : m.csv_export_memberships()}
		</Button>
	</div>
	<label class="grid max-w-xl gap-1 text-sm">
		<span class="font-medium">{m.csv_file()}</span>
		<input
			type="file"
			accept=".csv,.tsv,.txt,text/csv"
			aria-describedby="csv-panel-hint"
			class="min-h-control pointer-coarse:min-h-touch"
			disabled={busy}
			onchange={choose}
		/>
	</label>
	<p id="csv-panel-hint" class="max-w-xl text-xs text-muted">
		{file === "people" ? m.csv_people_hint() : m.csv_memberships_hint()}
	</p>

	<div role="status" class="flex flex-col gap-1">
		{#if busy}
			<p>{m.csv_wait()}</p>
		{:else if report}
			<p class="font-medium">
				{done ? m.csv_done_title({ name }) : m.csv_preview_title({ name })}
			</p>
			<p>
				{m.csv_summary({
					create: count("create"),
					update: count("update"),
					skipped: count("skipped"),
					error: count("error"),
				})}
			</p>
			{#if !done && importable === 0}
				<p>{m.csv_nothing()}</p>
			{:else if !done && count("error") > 0}
				<p>{m.csv_errors_left_out()}</p>
			{/if}
			{#if report.ignoredColumns.length > 0}
				<p>
					{m.csv_ignored_columns({ columns: report.ignoredColumns.join(", ") })}
				</p>
			{/if}
			{#if report.newGroups.length > 0}
				<p>
					{m.csv_new_groups({
						groups: report.newGroups.map((handle) => `@${handle}`).join(", "),
					})}
				</p>
			{/if}
		{/if}
	</div>
	{#if failure}<Alert kind="danger" role="alert">{failure}</Alert>{/if}

	{#if report}
		{#if !done}
			<div class="flex gap-2">
				<Button onclick={run} disabled={busy || importable === 0}>
					{m.csv_import()}
				</Button>
				<Button color="secondary" onclick={discard} disabled={busy}>
					{m.csv_discard()}
				</Button>
			</div>
		{/if}
		{#if notable.length > 0}
			<DataTable
				caption={m.csv_table()}
				key={(row) => String(row.row)}
				rows={notable.slice(0, SHOWN)}
				columns={[
					{
						id: "row",
						header: m.csv_column_row(),
						align: "end",
						cell: rowCell,
					},
					{
						id: "name",
						header: m.column_name(),
						rowHeader: true,
						cell: nameCell,
					},
					...(file === "memberships"
						? [{ id: "group", header: m.picker_group(), cell: groupCell }]
						: []),
					{ id: "result", header: m.csv_column_result(), cell: resultCell },
					{ id: "details", header: m.csv_column_details(), cell: detailsCell },
				]}
			/>
		{/if}
		{#if notable.length > SHOWN}
			<p>{m.csv_more({ count: notable.length - SHOWN })}</p>
		{/if}
	{/if}
</section>

{#snippet rowCell(row: RowReport)}{row.row}{/snippet}
{#snippet nameCell(row: RowReport)}{row.label}{/snippet}
{#snippet groupCell(row: RowReport)}{row.group ? `@${row.group}` : ""}{/snippet}
{#snippet resultCell(row: RowReport)}
	<Badge color={colors[row.status]}>{statusText(row.status)}</Badge>
{/snippet}
{#snippet detailsCell(row: RowReport)}{detailsText(row)}{/snippet}
