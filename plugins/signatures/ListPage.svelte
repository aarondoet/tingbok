<!--
	The protocols that wait for the signature of whoever is signed in. The server loads the list, so it works without
	JavaScript.
-->
<script lang="ts">
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		A,
		Heading,
		P,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import type { InferOutput } from "valibot";
	import type { declared } from "./actions.ts";
	import { m } from "./i18n.gen.js";
	import { protocolPage } from "./paths.ts";

	const { data }: { data: { output?: unknown } } = $props();

	const list = $derived(
		data.output as InferOutput<typeof declared.waiting.output>,
	);
</script>

<div class="space-y-4">
	<Heading level={1}>{m.heading()}</Heading>
	{#if list.protocols.length === 0}
		<P>{m.list_empty()}</P>
	{:else}
		<P>{m.list_intro()}</P>
		<div class="overflow-x-auto">
			<Table>
				<TableCaption class="sr-only">{m.heading()}</TableCaption>
				<TableHead>
					<TableRow>
						<TableHeaderCell scope="col">{m.column_protocol()}</TableHeaderCell>
						<TableHeaderCell scope="col">{m.column_role()}</TableHeaderCell>
						<TableHeaderCell scope="col">{m.column_since()}</TableHeaderCell>
					</TableRow>
				</TableHead>
				<TableBody>
					{#each list.protocols as { slug, typeName, date, roles, since } (slug)}
						<TableRow>
							<TableHeaderCell scope="row">
								<A standalone href={protocolPage(slug)}>
									{m.protocol_name({
										type: typeName,
										date: Temporal.PlainDate.from(date),
									})}
								</A>
							</TableHeaderCell>
							<TableCell>{m.roles({ roles })}</TableCell>
							<TableCell>
								{m.day({ date: Temporal.PlainDate.from(since) })}
							</TableCell>
						</TableRow>
					{/each}
				</TableBody>
			</Table>
		</div>
		{#if list.more}
			<P>{m.list_more({ count: list.protocols.length })}</P>
		{/if}
	{/if}
</div>
