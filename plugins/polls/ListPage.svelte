<!--
	The polls somebody started or is asked in, those that are open first. The server loads the list, so it works without
	JavaScript.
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
	import { NEW_PAGE, pollPage } from "./paths.ts";

	const { data }: { data: { output?: unknown } } = $props();

	const list = $derived(
		data.output as InferOutput<typeof declared.list.output>,
	);
</script>

<div class="space-y-4">
	<Heading level={1}>{m.heading()}</Heading>
	{#if list.mayCreate}
		<P><A standalone href={NEW_PAGE}>{m.list_new()}</A></P>
	{/if}
	{#if list.polls.length === 0}
		<P>{m.list_empty()}</P>
	{:else}
		<div class="overflow-x-auto">
			<Table>
				<TableCaption class="sr-only">{m.heading()}</TableCaption>
				<TableHead>
					<TableRow>
						<TableHeaderCell scope="col">{m.column_poll()}</TableHeaderCell>
						<TableHeaderCell scope="col">{m.column_state()}</TableHeaderCell>
						<TableHeaderCell scope="col">{m.column_deadline()}</TableHeaderCell>
					</TableRow>
				</TableHead>
				<TableBody>
					{#each list.polls as row (row.id)}
						<TableRow>
							<TableHeaderCell scope="row">
								<A standalone href={pollPage(row.id)}>{row.title}</A>
							</TableHeaderCell>
							<TableCell>
								<Badge color={stateColor(row.state)}>
									{stateText(row.state)}
								</Badge>
								{#if row.waiting}
									<Badge color="warning">{m.list_waiting()}</Badge>
								{/if}
								{#if row.mine}
									<Badge color="neutral">{m.list_mine()}</Badge>
								{/if}
							</TableCell>
							<TableCell>
								{#if row.deadline !== undefined}
									{m.at({ at: Temporal.PlainDateTime.from(row.deadline) })}
								{/if}
							</TableCell>
						</TableRow>
					{/each}
				</TableBody>
			</Table>
		</div>
		{#if list.more}
			<P>{m.list_more({ count: list.polls.length })}</P>
		{/if}
	{/if}
</div>
