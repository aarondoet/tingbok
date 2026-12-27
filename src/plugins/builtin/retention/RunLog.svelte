<!-- The newest runs with what they did to each kind of data, and the button that starts one after a question. -->
<script lang="ts">
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		Alert,
		Button,
		ConfirmDialog,
		type ConfirmationSnippet,
		DataTable,
		Heading,
		P,
		requestConfirmation,
	} from "@tingbok/plugin-sdk/ui";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";
	import type { Overview, RetentionActions } from "./view.ts";

	type Props = {
		actions: RetentionActions;
		runs: Overview["runs"];
		labelOf: (key: string) => string;
	};
	const { actions, runs, labelOf }: Props = $props();
	type Run = Overview["runs"][number];

	let error = $state<string | undefined>();
	let started = $state(false);

	const stateText: Record<Run["state"], () => string> = {
		running: m.runs_state_running,
		done: m.runs_state_done,
		failed: m.runs_state_failed,
	};

	/** What a run did, a sentence per kind of data it changed or could not finish. */
	const linesOf = (run: Run) =>
		Object.entries(run.counts).flatMap(([key, count]) => {
			const name = labelOf(key);
			const { marked, purged, released, failed, kept } = count;
			return [
				...(marked + purged + released + failed > 0
					? [m.runs_counts({ name, marked, purged, released, failed })]
					: []),
				...(kept ? [m.runs_kept({ name, count: kept })] : []),
				...(count.error ? [m.runs_error({ name })] : []),
			];
		});

	async function start() {
		if (!(await requestConfirmation(confirmRun, undefined))) return;
		error = undefined;
		try {
			await actions.runNow({});
			started = true;
		} catch {
			error = errorText();
		}
	}
</script>

{#snippet confirmRun({
	confirm,
	abort,
}: Parameters<ConfirmationSnippet<undefined>>[0])}
	<ConfirmDialog
		title={m.runs_now_title()}
		confirmLabel={m.runs_now()}
		danger
		onconfirm={confirm}
		onabort={abort}
	>
		{m.runs_now_consequence()}
	</ConfirmDialog>
{/snippet}

{#snippet startedCell(row: Run)}
	<span class="block">
		{m.at({ at: Temporal.Instant.from(row.startedAt) })}
	</span>
	{#if row.manual}<span class="block text-muted">{m.runs_manual()}</span>{/if}
{/snippet}
{#snippet stateCell(row: Run)}{stateText[row.state]()}{/snippet}
{#snippet countsCell(row: Run)}
	{#each linesOf(row) as line, index (index)}
		<span class="block">{line}</span>
	{:else}
		{m.runs_nothing()}
	{/each}
{/snippet}

<Heading level={2}>{m.runs_title()}</Heading>
{#if error}<Alert kind="danger" role="alert">{error}</Alert>{/if}
{#if started}<P role="status">{m.runs_now_done()}</P>{/if}
<div>
	<Button color="danger" onclick={start}>{m.runs_now()}</Button>
</div>
<DataTable
	caption={m.runs_title()}
	key={(row) => row.id}
	rows={runs}
	columns={[
		{
			id: "started",
			header: m.runs_column_started(),
			rowHeader: true,
			cell: startedCell,
		},
		{ id: "state", header: m.runs_column_state(), cell: stateCell },
		{ id: "counts", header: m.runs_column_counts(), cell: countsCell },
	]}
>
	{#snippet empty()}{m.runs_empty()}{/snippet}
</DataTable>
