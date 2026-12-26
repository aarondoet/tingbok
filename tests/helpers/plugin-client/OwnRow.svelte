<!-- Test helper: a plugin's own row of the protocol list, without the original. -->
<script lang="ts">
	import type { OverrideProps } from "@tingbok/plugin-sdk";
	import { A, TableCell, TableRow } from "@tingbok/plugin-sdk/ui";

	const { href, date, typeName, statusLabel }: OverrideProps<"ProtocolRow"> =
		$props();
</script>

<TableRow>
	<TableCell>{date}</TableCell>
	<TableCell><A standalone {href}>Minutes of {date}</A></TableCell>
	<TableCell>{typeName}</TableCell>
	<TableCell>{statusLabel}</TableCell>
</TableRow>
