<!--
	The resolutions somebody takes part in or may read, those that still run first. The server loads the list, so it
	works without JavaScript.
-->
<script lang="ts">
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		A,
		Badge,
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
	import { stateColor, stateText } from "./labels.ts";
	import { draftPage, resolutionPage } from "./paths.ts";

	const { data }: { data: { output?: unknown } } = $props();

	const list = $derived(
		data.output as InferOutput<typeof declared.list.output>,
	);
</script>

<div class="space-y-4">
	<Heading level={1}>{m.heading()}</Heading>
	{#if list.types.length > 0}
		<ul class="flex flex-wrap gap-x-4">
			{#each list.types as { id, name } (id)}
				<li>
					<A standalone href={draftPage(id)}>{m.list_new({ type: name })}</A>
				</li>
			{/each}
		</ul>
	{/if}
	{#if list.resolutions.length === 0}
		<P>{m.list_empty()}</P>
	{:else}
		<div class="overflow-x-auto">
			<Table>
				<TableCaption class="sr-only">{m.heading()}</TableCaption>
				<TableHead>
					<TableRow>
						<TableHeaderCell scope="col">
							{m.column_resolution()}
						</TableHeaderCell>
						<TableHeaderCell scope="col">{m.column_type()}</TableHeaderCell>
						<TableHeaderCell scope="col">{m.column_state()}</TableHeaderCell>
						<TableHeaderCell scope="col">{m.column_deadline()}</TableHeaderCell>
					</TableRow>
				</TableHead>
				<TableBody>
					{#each list.resolutions as row (row.id)}
						<TableRow>
							<TableHeaderCell scope="row">
								<A standalone href={resolutionPage(row.id)}>
									{`${row.id} ${row.title}`}
								</A>
							</TableHeaderCell>
							<TableCell>{row.typeName}</TableCell>
							<TableCell>
								<Badge color={stateColor(row.state)}>
									{stateText(row.state)}
								</Badge>
								{#if row.waiting}
									<Badge color="warning">{m.list_waiting()}</Badge>
								{/if}
							</TableCell>
							<TableCell>
								{m.at({ at: Temporal.PlainDateTime.from(row.deadline) })}
							</TableCell>
						</TableRow>
					{/each}
				</TableBody>
			</Table>
		</div>
		{#if list.more}
			<P>{m.list_more({ count: list.resolutions.length })}</P>
		{/if}
	{/if}
</div>
