<!-- The data no rule can be given for, each with the reason, and where the logs' own ages are set. -->
<script lang="ts">
	import { DataTable, Heading, P } from "@tingbok/plugin-sdk/ui";
	import { m } from "./i18n.gen.js";
	import type { DatasetEntry } from "./view.ts";

	const { datasets }: { datasets: readonly DatasetEntry[] } = $props();
	const exempt = $derived(
		datasets.flatMap(({ key, label, exempt: reason }) =>
			reason === undefined ? [] : [{ key, label, reason }],
		),
	);
	type Row = (typeof exempt)[number];

	const reasonText: Record<Row["reason"], () => string> = {
		configuration: m.exempt_configuration,
		protocol: m.exempt_protocol,
		event: m.exempt_event,
		account: m.exempt_account,
		log: m.exempt_log,
		unsupported: m.exempt_unsupported,
	};
</script>

{#snippet labelCell(row: Row)}{row.label}{/snippet}
{#snippet reasonCell(row: Row)}{reasonText[row.reason]()}{/snippet}

<Heading level={2}>{m.exempt_title()}</Heading>
<DataTable
	caption={m.exempt_title()}
	key={(row) => row.key}
	rows={exempt}
	columns={[
		{
			id: "data",
			header: m.exempt_column_data(),
			rowHeader: true,
			cell: labelCell,
		},
		{ id: "reason", header: m.exempt_column_reason(), cell: reasonCell },
	]}
/>
<P class="max-w-prose">{m.exempt_audit()}</P>
<P class="max-w-prose">{m.exempt_mail()}</P>
