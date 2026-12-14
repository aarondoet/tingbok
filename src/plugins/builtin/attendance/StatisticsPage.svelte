<!--
	The attendance statistics of one meeting type over a period: the protocols with attendance recorded,
	and per person the times attended, the rate among those protocols, and the first appearance. The
	types offered are the ones the caller may read internally. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		Alert,
		Badge,
		Button,
		DatePicker,
		Field,
		Heading,
		NoScriptNotice,
		P,
		Select,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("builtin:attendance");
	type Types = Awaited<ReturnType<typeof actions.types>>;
	type Stats = Awaited<ReturnType<typeof actions.statistics>>;

	let types = $state<Types | undefined>(undefined);
	let typeId = $state("");
	let from = $state<Temporal.PlainDate | undefined>(undefined);
	let to = $state<Temporal.PlainDate | undefined>(undefined);
	let stats = $state<Stats | undefined>(undefined);
	let failed = $state(false);

	onMount(() => {
		actions
			.types({})
			.then((found) => {
				types = found;
				typeId = found[0]?.id ?? "";
			})
			.catch(() => {
				failed = true;
			});
	});

	/** Reads the statistics of the chosen type and period; the form's submit, without a page load. */
	async function show(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		failed = false;
		try {
			stats = await actions.statistics({
				meetingType: typeId,
				...(from === undefined ? {} : { from: from.toString() }),
				...(to === undefined ? {} : { to: to.toString() }),
			});
		} catch {
			stats = undefined;
			failed = true;
		}
	}
</script>

<NoScriptNotice />
<div class="flex flex-col gap-6">
	<Heading level={1}>{m.page_statistics_title()}</Heading>

	{#if types === undefined}
		{#if failed}
			<Alert kind="danger">{m.stats_failed()}</Alert>
		{:else}
			<P>{m.stats_loading()}</P>
		{/if}
	{:else if types.length === 0}
		<P>{m.stats_no_types()}</P>
	{:else}
		<form class="flex flex-wrap items-end gap-3" onsubmit={show}>
			<Field label={m.stats_type()}>
				<Select bind:value={typeId}>
					<!-- v8 ignore start -- generated fallbacks of the option list: a type has a name, and the list is loaded once -->
					{#each types as type (type.id)}
						<option value={type.id}>{type.name} ({type.shortName})</option>
					{/each}
					<!-- v8 ignore stop -->
				</Select>
			</Field>
			<Field label={m.stats_from()}>
				<DatePicker bind:value={from} />
			</Field>
			<Field label={m.stats_to()}>
				<DatePicker bind:value={to} />
			</Field>
			<Button type="submit">{m.stats_show()}</Button>
		</form>

		{#if failed}
			<Alert kind="danger">{m.stats_failed()}</Alert>
		{/if}

		{#if stats !== undefined}
			<P>{m.stats_protocols({ count: stats.protocols })}</P>
			{#if stats.people.length === 0}
				<P>{m.stats_empty()}</P>
			{:else}
				<Table>
					<TableCaption>{m.stats_caption()}</TableCaption>
					<TableHead>
						<TableRow>
							<TableHeaderCell scope="col">{m.stats_person()}</TableHeaderCell>
							<TableHeaderCell scope="col">
								{m.stats_attended()}
							</TableHeaderCell>
							<TableHeaderCell scope="col">{m.stats_rate()}</TableHeaderCell>
							<TableHeaderCell scope="col">{m.stats_first()}</TableHeaderCell>
						</TableRow>
					</TableHead>
					<TableBody>
						<!-- v8 ignore start -- generated fallback of the name cell: a person always has a name -->
						{#each stats.people as person (person.personId)}
							<TableRow>
								<TableCell>
									{person.displayName}
									{#if person.kind === "guest"}
										<Badge>{m.panel_guest()}</Badge>
									{/if}
								</TableCell>
								<TableCell>{person.attended}</TableCell>
								<TableCell>
									{m.stats_rate_value({ rate: person.rate })}
								</TableCell>
								<TableCell>{person.firstAppearance}</TableCell>
							</TableRow>
						{/each}
						<!-- v8 ignore stop -->
					</TableBody>
				</Table>
			{/if}
		{/if}
	{/if}
</div>
