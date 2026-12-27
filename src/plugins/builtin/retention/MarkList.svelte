<!-- The records a run marked, each with the day its grace period ends, or the exempt ones; both can be changed. -->
<script lang="ts">
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		Alert,
		Button,
		DataTable,
		Field,
		Heading,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";
	import type { RetentionActions } from "./view.ts";

	type Props = {
		actions: RetentionActions;
		labelOf: (key: string) => string;
		/** Loads the list again when it changes. */
		version: number;
	};
	const { actions, labelOf, version }: Props = $props();

	type Mark = Awaited<ReturnType<RetentionActions["marks"]>>["marks"][number];
	let shown = $state<"marked" | "exempt">("marked");
	let marks = $state<Mark[]>([]);
	let more = $state(false);
	let error = $state<string | undefined>();

	/** Counts the requests, so that an answer that comes late does not replace a newer one. */
	let latest = 0;
	async function load(state: "marked" | "exempt", after?: Mark) {
		const request = (latest += 1);
		try {
			const page = await actions.marks({
				state,
				...(after === undefined
					? {}
					: { after: { dataset: after.dataset, recordId: after.recordId } }),
			});
			if (request !== latest) return;
			marks = after === undefined ? page.marks : [...marks, ...page.marks];
			more = page.more;
		} catch {
			error = errorText();
		}
	}
	$effect(() => {
		void version;
		const state = shown;
		// A call reads and writes state of its own (what is pending), which must not run this again.
		void untrack(() => load(state));
	});

	async function toggle(mark: Mark) {
		error = undefined;
		try {
			const { refused } = await actions.setExempt({
				dataset: mark.dataset,
				recordId: mark.recordId,
				exempt: shown === "marked",
			});
			if (refused !== undefined) error = errorText(refused);
			await load(shown);
		} catch {
			error = errorText();
		}
	}
	const at = (instant: string) => m.at({ at: Temporal.Instant.from(instant) });
</script>

{#snippet recordCell(row: Mark)}{row.title}{/snippet}
{#snippet dataCell(row: Mark)}{labelOf(row.dataset)}{/snippet}
{#snippet sinceCell(row: Mark)}{at(row.at)}{/snippet}
{#snippet purgeCell(row: Mark)}
	<span class="block">{row.purgeAt ? at(row.purgeAt) : ""}</span>
	{#if row.keptBecause}
		<span class="block text-muted">
			{m.marks_kept({ reason: row.keptBecause })}
		</span>
	{/if}
{/snippet}
{#snippet actionCell(row: Mark)}
	<Button color="secondary" onclick={() => toggle(row)}>
		{shown === "marked"
			? m.marks_exempt_action({ name: row.title })
			: m.marks_lift_action({ name: row.title })}
	</Button>
{/snippet}

<Heading level={2}>{m.marks_title()}</Heading>
{#if error}<Alert kind="danger" role="alert">{error}</Alert>{/if}
<Field label={m.marks_show()}>
	<Select bind:value={shown}>
		<option value="marked">{m.marks_marked()}</option>
		<option value="exempt">{m.marks_exempt()}</option>
	</Select>
</Field>
<DataTable
	caption={m.marks_title()}
	key={(row) => `${row.dataset}/${row.recordId}`}
	rows={marks}
	columns={[
		{
			id: "record",
			header: m.marks_column_record(),
			rowHeader: true,
			cell: recordCell,
		},
		{ id: "data", header: m.marks_column_data(), cell: dataCell },
		{ id: "since", header: m.marks_column_since(), cell: sinceCell },
		...(shown === "marked"
			? [{ id: "purge", header: m.marks_column_purge(), cell: purgeCell }]
			: []),
		{ id: "action", header: m.marks_column_action(), cell: actionCell },
	]}
>
	{#snippet empty()}{m.marks_empty()}{/snippet}
</DataTable>
{#if more}
	<Button color="secondary" onclick={() => load(shown, marks.at(-1))}>
		{m.marks_more()}
	</Button>
{/if}
