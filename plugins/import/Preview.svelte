<!-- What the chosen files hold, and what somebody decides about it before anything is imported. -->
<script lang="ts">
	import { usePluginAccess } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		A,
		Alert,
		Badge,
		Button,
		type ComboboxOption,
		DataTable,
		DatePicker,
		Details,
		Field,
		Heading,
		Li,
		P,
		Radio,
		Select,
		Ul,
	} from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import type {} from "@tingbok/plugin-sdk/builtin/people";
	import { STATES, type TargetState } from "./actions.ts";
	import { dayOf, readDate } from "./dates.ts";
	import { m } from "./i18n.gen.js";
	import { problemText, stateText } from "./labels.ts";
	import {
		isFromHere,
		type PlannedPerson,
		peopleIn,
		type TypeInfo,
		typeGroups,
	} from "./plan.ts";
	import type { Identity, Job } from "./run.ts";
	import type { Source, SourceProtocol } from "./source.ts";

	type Known = {
		key: string;
		path: string;
		as: "imported" | "unfinished" | "original";
	};
	type Props = {
		source: Source;
		/** The meeting types the user may create protocols of. */
		types: readonly TypeInfo[];
		known: readonly Known[];
		/** The people here who have a handle that the files name. */
		people: readonly { personId: string; handle?: string; name: string }[];
		onstart: (job: Pick<Job, "protocols" | "people" | "to">) => unknown;
	};
	const { source, types, known, people, onstart }: Props = $props();

	const PersonPicker = usePluginAccess().get("builtin:people")?.PersonPicker;
	const knownAs = $derived(new Map(known.map((entry) => [entry.key, entry])));
	const isHere = ({ key }: SourceProtocol) =>
		(knownAs.get(key)?.as ?? "unfinished") !== "unfinished";
	const here = $derived(source.protocols.filter(isHere));
	const importable = $derived(source.protocols.filter((p) => !isHere(p)));

	let selected = $state(untrack(() => importable.map(({ key }) => key)));
	const chosen = $derived(
		importable.filter(({ key }) => selected.includes(key)),
	);

	/** Where the protocols of each type in the files go. */
	const goesTo = $state<Record<string, string>>(
		untrack(() =>
			Object.fromEntries(
				typeGroups(importable, types).map(({ id, match }) => [id, match]),
			),
		),
	);
	const groups = $derived(typeGroups(chosen, types));

	const dates = $state<Record<string, Temporal.PlainDate | undefined>>({});
	const undated = $derived(chosen.filter(({ date }) => date === undefined));
	const dateOf = ({ key, date }: SourceProtocol) =>
		date ?? dates[key]?.toString();

	type Choice = "match" | "pick" | "guest" | "leave";
	const matchOf = ({ handle }: PlannedPerson) =>
		people.find((person) => handle !== undefined && person.handle === handle);
	const nameOf = ({ id, name, handle }: PlannedPerson) => name ?? handle ?? id;
	const firstChoice = (person: PlannedPerson): Choice =>
		matchOf(person) ? "match" : person.name === undefined ? "leave" : "guest";
	const everybody = untrack(() => peopleIn(importable, source.people));
	const choices = $state<Record<string, Choice>>(
		Object.fromEntries(
			everybody.map((person) => [person.id, firstChoice(person)]),
		),
	);
	const picked = $state<Record<string, ComboboxOption[]>>(
		Object.fromEntries(everybody.map(({ id }) => [id, []])),
	);
	const fromHere = $derived(isFromHere(chosen, types));
	const present = $derived(peopleIn(chosen, source.people));

	/** Who somebody is here; nobody when they are left out. */
	function identityOf(person: PlannedPerson): Identity | undefined {
		if (fromHere) return { personId: person.id };
		switch (choices[person.id]) {
			case "match":
				return { personId: matchOf(person)!.personId };
			case "guest":
				return { guest: person.name! };
			case "pick": {
				const [option] = picked[person.id]!;
				return option && { personId: option.value.replace("person:", "") };
			}
			default:
				return undefined;
		}
	}

	let to = $state<TargetState>("planned");
	const complete = $derived(
		chosen.length > 0 &&
			groups.every(({ id }) => goesTo[id] !== "") &&
			chosen.every((protocol) => dateOf(protocol) !== undefined),
	);

	function start() {
		onstart({
			protocols: chosen.map((protocol) => ({
				...protocol,
				typeId: goesTo[protocol.type?.id ?? ""]!,
				date: dateOf(protocol)!,
			})),
			people: present.flatMap((person) => {
				const is = identityOf(person);
				return is === undefined ? [] : [{ source: person.id, is }];
			}),
			to,
		});
	}
</script>

{#if source.problems.length > 0}
	<Alert kind="warning" title={m.problems()}>
		<Ul>
			{#each source.problems as { path, reason }, index (index)}
				<Li><span class="font-medium">{path}</span>: {problemText(reason)}</Li>
			{/each}
		</Ul>
	</Alert>
{/if}

{#if here.length > 0}
	<Details>
		{#snippet summary()}{m.known({ count: here.length })}{/snippet}
		<Ul>
			{#each here as { key, name } (key)}
				<Li><A standalone href={knownAs.get(key)!.path}>{name}</A></Li>
			{/each}
		</Ul>
	</Details>
{/if}

{#if importable.length > 0}
	<section class="space-y-2">
		<Heading level={2}>{m.protocols()}</Heading>
		<DataTable
			caption={m.protocols()}
			rows={importable}
			key={(row) => row.key}
			selection={{
				name: "protocol",
				rowLabel: ({ name }) => m.select({ name }),
			}}
			bind:selected
			columns={[
				{
					id: "name",
					header: m.column_name(),
					rowHeader: true,
					cell: nameCell,
				},
				{ id: "date", header: m.column_date(), cell: dateCell },
				{ id: "type", header: m.column_type(), cell: typeCell },
				{
					id: "attachments",
					header: m.column_attachments(),
					align: "end",
					cell: attachmentsCell,
				},
			]}
		/>
	</section>

	{#if undated.length > 0}
		<section class="max-w-xl space-y-2">
			<Heading level={2}>{m.dates()}</Heading>
			<P>{m.dates_hint()}</P>
			{#each undated as { key, name } (key)}
				<Field label={name}>
					<DatePicker bind:value={dates[key]} />
				</Field>
			{/each}
		</section>
	{/if}

	<section class="max-w-xl space-y-2">
		<Heading level={2}>{m.types()}</Heading>
		{#if types.length === 0}
			<Alert kind="warning">{m.types_none()}</Alert>
		{/if}
		{#each groups as { id, name } (id)}
			<Field
				label={name === undefined ? m.type_of_loose() : m.type_of({ name })}
			>
				<Select bind:value={goesTo[id]}>
					<option value="">{m.type_choose()}</option>
					{#each types as type (type.id)}
						<option value={type.id + ""}>{type.name}</option>
					{/each}
				</Select>
			</Field>
		{/each}
	</section>

	{#if present.length > 0 && !fromHere}
		<section class="max-w-xl space-y-2">
			<Heading level={2}>{m.people()}</Heading>
			<P>{m.people_hint()}</P>
			{#each present as person (person.id)}
				{const name = $derived(nameOf(person))}
				{const match = $derived(matchOf(person))}
				<Field label={m.person({ name, count: person.count })}>
					<Select bind:value={choices[person.id]}>
						{#if match}
							<option value="match">
								{m.person_match({ name: match.name, handle: person.handle! })}
							</option>
						{/if}
						{#if person.name !== undefined}
							<option value="guest">
								{m.person_guest({ name: person.name })}
							</option>
						{/if}
						{#if PersonPicker}
							<option value="pick">{m.person_pick()}</option>
						{/if}
						<option value="leave">{m.person_leave()}</option>
					</Select>
				</Field>
				{#if PersonPicker && choices[person.id] === "pick"}
					<Field label={m.person_picker({ name })}>
						<PersonPicker bind:selected={picked[person.id]} />
					</Field>
				{/if}
			{/each}
		</section>
	{/if}

	<section class="max-w-xl space-y-2">
		<Field group label={m.state()} hint={m.state_hint()}>
			{#each STATES as state (state)}
				<Radio name="state" value={state} bind:group={to}>
					{stateText(state)}
				</Radio>
			{/each}
		</Field>
		{#if to !== "planned"}
			<Alert kind="warning" role="status">{m.state_warning()}</Alert>
		{/if}
	</section>

	<div class="space-y-1">
		<Button onclick={start} disabled={!complete}>
			{m.start({ count: chosen.length })}
		</Button>
		{#if chosen.length > 0 && !complete}<P>{m.incomplete()}</P>{/if}
	</div>
{/if}

{#snippet nameCell({ key, name }: SourceProtocol)}
	<span>{name}</span>
	{#if knownAs.has(key)}<Badge color="primary">{m.unfinished()}</Badge>{/if}
{/snippet}
{#snippet dateCell({ date }: SourceProtocol)}
	{const day = $derived(readDate(date))}
	{#if day}{m.meeting_day({ date: dayOf(day) })}{/if}
{/snippet}
{#snippet typeCell({ type }: SourceProtocol)}{type?.name}{/snippet}
{#snippet attachmentsCell({ attachments }: SourceProtocol)}
	{attachments.length}
{/snippet}
