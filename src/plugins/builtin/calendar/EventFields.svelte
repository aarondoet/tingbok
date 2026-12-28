<!--
	What an event says, as fields: title, times, repeat, place, description and who is invited. The forms that create and
	change an event show it and read it with `read()`, which answers nothing and names the field when something is wrong.
	The start is a date (all day) or a date and time, written as text in the form the hint shows.
-->
<script module lang="ts">
	import type { TypedAddress } from "./addresses.ts";

	/** An event as the fields show it first. */
	export type FieldValues = {
		title: string;
		start: string;
		end?: string;
		allDay: boolean;
		location?: string;
		description?: string;
		/** The rule of a series. */
		rule?: string;
		/** Who is invited already. */
		attendees: { id: string; name: string }[];
	};

	/** An event as the fields say it. */
	export type TypedEvent = {
		title: string;
		start: string;
		end?: string;
		allDay: boolean;
		location?: string;
		description?: string;
		rule?: string;
		people?: string[];
		groups?: string[];
		addresses?: TypedAddress[];
		/** Who stays invited. */
		attendees?: string[];
	};
</script>

<script lang="ts">
	import { usePluginAccess } from "@tingbok/plugin-sdk/client";
	import {
		formFromRecurrence,
		moveRecurrenceForm,
		newRecurrenceForm,
		type RecurrenceForm,
		recurrenceFromForm,
	} from "@tingbok/plugin-sdk/recurrence";
	import { Temporal } from "@tingbok/plugin-sdk/time";
	import {
		Checkbox,
		type ComboboxOption,
		Field,
		Input,
		P,
		RecurrenceBuilder,
		Textarea,
	} from "@tingbok/plugin-sdk/ui";
	import { untrack } from "svelte";
	import { readAddresses } from "./addresses.ts";
	import { m } from "./i18n.gen.js";
	import { repeatText } from "./repeats.ts";

	const {
		values = { title: "", start: "", allDay: false, attendees: [] },
		single = false,
	}: {
		/** What the event says now, for a change. */
		values?: FieldValues;
		/** One date of a series: it has no repeat and no attendees of its own. */
		single?: boolean;
	} = $props();

	const access = usePluginAccess();
	// Without the people directory, others are invited by their address.
	const PersonPicker = $derived(access.get("builtin:people")?.PersonPicker);

	// The fields start with the values; a form for another event is another instance.
	const first = untrack(() => values);
	let title = $state(first.title);
	let allDay = $state(first.allDay);
	let start = $state(first.start);
	let end = $state(first.end ?? "");
	let location = $state(first.location ?? "");
	let description = $state(first.description ?? "");
	let staying = $state(first.attendees.map(({ id }) => id));
	let invited = $state<ComboboxOption[]>([]);
	let addresses = $state("");
	let titleError = $state("");
	let addressError = $state("");
	let repeats = $state(first.rule !== undefined);
	/** A rule of a plugin that the builder has no fields for; it stays as it is. */
	let otherRule = $state<string>();
	let repeat = $state<RecurrenceForm>();

	/** The start as the builder takes it, once it is a date. */
	const startAt = $derived.by(() => {
		try {
			const time = /[T ](\d{2}:\d{2})/.exec(start)?.[1];
			return {
				date: Temporal.PlainDate.from(start.trim().slice(0, 10)),
				time: allDay || time === undefined ? "00:00" : time,
			};
		} catch {
			return undefined;
		}
	});

	if (first.rule !== undefined) {
		try {
			repeat = formFromRecurrence({
				rrule: first.rule,
				dtstart: first.allDay ? `${first.start}T00:00` : first.start,
			});
		} catch {
			otherRule = first.rule;
		}
	}

	// The repeat begins at the start of the event, which is typed above it.
	$effect(() => {
		if (startAt === undefined) return;
		const at = startAt;
		untrack(() => {
			repeat =
				repeat === undefined
					? newRecurrenceForm(at)
					: moveRecurrenceForm(repeat, at);
		});
	});

	/** The ids of the chosen people or groups; an option of the picker is `person:<id>` or `group:<id>`. */
	const chosen = (prefix: string): string[] =>
		invited
			.filter(({ value }) => value.startsWith(prefix))
			.map(({ value }) => value.slice(prefix.length));

	function toggle(id: string): void {
		staying = staying.includes(id)
			? staying.filter((item) => item !== id)
			: [...staying, id];
	}

	/** The rule the fields say, or an empty text while they say none that is possible. */
	const ruleText = (): string => {
		if (otherRule !== undefined) return otherRule;
		try {
			return recurrenceFromForm(repeat!).rrule;
		} catch {
			return "";
		}
	};

	/** What the fields say. A repeat that is not possible comes with an empty rule, which the server refuses. */
	export function read(): TypedEvent | undefined {
		titleError = "";
		addressError = "";
		if (title.trim() === "") {
			titleError = m.form_title_required();
			return undefined;
		}
		const typed = readAddresses(addresses);
		if ("wrong" in typed) {
			addressError = m.form_addresses_wrong({ line: typed.wrong });
			return undefined;
		}
		return {
			title: title.trim(),
			start: start.trim(),
			...(end.trim() === "" ? {} : { end: end.trim() }),
			allDay,
			...(location.trim() === "" ? {} : { location: location.trim() }),
			...(description.trim() === "" ? {} : { description: description.trim() }),
			...(single
				? {}
				: {
						...(repeats ? { rule: ruleText() } : {}),
						people: chosen("person:"),
						groups: chosen("group:"),
						addresses: typed.addresses,
						...(first.attendees.length === 0 ? {} : { attendees: staying }),
					}),
		};
	}
</script>

<Field label={m.form_title()} error={titleError}>
	<Input bind:value={title} required />
</Field>
<Checkbox bind:checked={allDay}>{m.form_all_day()}</Checkbox>
<Field label={m.form_start()} hint={m.form_start_hint()}>
	<Input bind:value={start} required />
</Field>
<Field label={m.form_end()}>
	<Input bind:value={end} />
</Field>
{#if !single}
	<Checkbox bind:checked={repeats}>{m.form_repeats()}</Checkbox>
	{#if repeats && startAt === undefined}
		<P>{m.form_repeats_start()}</P>
	{:else if repeats && otherRule !== undefined}
		<P>
			{m.series_repeats({ text: repeatText(otherRule, startAt!.date) })}
		</P>
	{:else if repeats && repeat !== undefined}
		<RecurrenceBuilder bind:form={repeat} startFields={false} {allDay} />
	{/if}
{/if}
<Field label={m.form_location()}>
	<Input bind:value={location} />
</Field>
<Field label={m.form_description()}>
	<Input bind:value={description} />
</Field>
{#if !single}
	<fieldset class="flex flex-col gap-4">
		<legend class="font-medium">{m.form_attendees()}</legend>
		<p class="text-sm">{m.form_attendees_hint()}</p>
		{#if first.attendees.length > 0}
			<Field label={m.form_attendees_stay()} group>
				<div class="flex flex-col gap-1">
					{#each first.attendees as { id, name } (id)}
						<Checkbox
							checked={staying.includes(id)}
							onchange={() => toggle(id)}
						>
							{name}
						</Checkbox>
					{/each}
				</div>
			</Field>
		{/if}
		{#if PersonPicker}
			<Field
				label={first.attendees.length > 0
					? m.form_more_people()
					: m.form_people()}
			>
				<PersonPicker multiple includeGroups bind:selected={invited} />
			</Field>
		{/if}
		<Field
			label={first.attendees.length > 0
				? m.form_more_addresses()
				: m.form_addresses()}
			hint={m.form_addresses_hint()}
			error={addressError}
		>
			<Textarea bind:value={addresses} />
		</Field>
	</fieldset>
{/if}
