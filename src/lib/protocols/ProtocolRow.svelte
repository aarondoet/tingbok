<!--
	A protocol in the protocol list: a table row. Plugins may replace it (`ProtocolRow` of
	`ctx.ui.override`). Works without JavaScript.
-->
<script lang="ts">
	import type { ProtocolRowProps } from "@tingbok/plugin-sdk";
	import { A, Badge, TableCell, TableRow } from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";

	const {
		href,
		slug,
		date,
		typeName,
		statusLabel,
		hasInternal,
	}: ProtocolRowProps = $props();
</script>

<TableRow>
	<TableCell>{date}</TableCell>
	<TableCell>
		<A standalone {href}>{slug}</A>
		{#if hasInternal}
			<Badge color="warning">{m.protocols_internal_chip()}</Badge>
		{/if}
	</TableCell>
	<TableCell>{typeName}</TableCell>
	<TableCell><Badge>{statusLabel}</Badge></TableCell>
</TableRow>
