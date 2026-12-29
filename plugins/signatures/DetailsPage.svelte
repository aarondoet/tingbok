<!--
	Who signed a protocol, for everybody who may read it, also without an account. The server loads the page, so it works
	without JavaScript.
-->
<script lang="ts">
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import { Alert, Heading, P } from "@tingbok/plugin-sdk/ui";
	import type { InferOutput } from "valibot";
	import type { declared } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import Overview from "./Overview.svelte";

	const { data }: { data: { output?: unknown } } = $props();

	const protocol = $derived(
		(data.output as InferOutput<typeof declared.details.output>).protocol,
	);
</script>

<div class="space-y-4">
	<Heading level={1}>{m.heading_signatures()}</Heading>
	{#if protocol === undefined}
		<Alert kind="info">{m.details_missing()}</Alert>
	{:else}
		<P>
			{m.protocol_name({
				type: protocol.typeName,
				date: Temporal.PlainDate.from(protocol.date),
			})}
		</P>
		<Overview view={protocol.view} slug={protocol.slug} />
		{#if protocol.view.state === "signed"}
			<P>
				{protocol.view.level === "advanced"
					? m.details_check_advanced()
					: m.details_check()}
			</P>
		{:else}
			<noscript><P>{m.noscript()}</P></noscript>
		{/if}
	{/if}
</div>
