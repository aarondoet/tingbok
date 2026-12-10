<!--
	The recurrence builder: a repeat (weekly or monthly, every few weeks or months, on chosen
	weekdays or on a weekday of the month), a start date and time, and an end. Every field is a
	native form control named `${name}.…`, so a form sends the fields without JavaScript and the
	server builds the rule with `recurrenceFromForm`. The preview lists the first five occurrences
	from the start (with JavaScript, and in the server's output for the form's initial values).
-->
<script lang="ts">
	import {
		Checkbox,
		DatePicker,
		Field,
		Input,
		Radio,
		Select,
		TimePicker,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import {
		type RecurrenceForm,
		recurrenceFromForm,
	} from "#lib/time/recurrence-form.ts";
	import {
		firstOccurrences,
		parseRecurrence,
		type Weekday,
	} from "#lib/time/recurrence.ts";
	import { Temporal } from "#lib/time/temporal.ts";

	type Props = {
		form: RecurrenceForm;
		/** The prefix of the field names (`recurrence.freq`, `recurrence.interval`, …). */
		name?: string;
		/** Today's date, from the server (it knows the time zone); the calendar opens there. */
		today?: Temporal.PlainDate;
	};
	let { form = $bindable(), name = "recurrence", today }: Props = $props();

	const weekdays: readonly Weekday[] = [
		"MO",
		"TU",
		"WE",
		"TH",
		"FR",
		"SA",
		"SU",
	];
	const weekdayName: Record<Weekday, () => string> = {
		MO: m.recurrence_weekday_mo,
		TU: m.recurrence_weekday_tu,
		WE: m.recurrence_weekday_we,
		TH: m.recurrence_weekday_th,
		FR: m.recurrence_weekday_fr,
		SA: m.recurrence_weekday_sa,
		SU: m.recurrence_weekday_su,
	};
	const ordinals = ["1", "2", "3", "4", "5", "-1"] as const;
	const ordinalName: Record<(typeof ordinals)[number], () => string> = {
		"1": m.recurrence_ordinal_1,
		"2": m.recurrence_ordinal_2,
		"3": m.recurrence_ordinal_3,
		"4": m.recurrence_ordinal_4,
		"5": m.recurrence_ordinal_5,
		"-1": m.recurrence_ordinal_last,
	};

	/** The first five occurrences, or `valid: false` when the fields do not form a rule. */
	const preview = $derived.by(() => {
		try {
			const recurrence = parseRecurrence(recurrenceFromForm(form));
			return { valid: true, items: firstOccurrences(recurrence, 5) };
		} catch {
			return { valid: false, items: [] };
		}
	});

	const every = $derived(Number(form.interval) || 1);
	const startDate = $derived(parseDate(form.date));
	const untilDate = $derived(parseDate(form.until));
	const startTime = $derived(parseTime(form.time));

	function parseDate(value: string): Temporal.PlainDate | undefined {
		try {
			return Temporal.PlainDate.from(value);
		} catch {
			return undefined;
		}
	}

	function parseTime(value: string): Temporal.PlainTime | undefined {
		try {
			return Temporal.PlainTime.from(value);
		} catch {
			return undefined;
		}
	}

	/** A weekday checkbox changed: its value is the weekday's code. */
	function setWeekday(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const day = input.value as Weekday;
		form.weekdays = input.checked
			? weekdays.filter((code) => code === day || form.weekdays.includes(code))
			: form.weekdays.filter((code) => code !== day);
	}
</script>

<div class="grid gap-3">
	<Field label={m.recurrence_repeats()} group>
		<Radio name={`${name}.freq`} value="WEEKLY" bind:group={form.freq}>
			{m.recurrence_weekly()}
		</Radio>
		<Radio name={`${name}.freq`} value="MONTHLY" bind:group={form.freq}>
			{m.recurrence_monthly()}
		</Radio>
	</Field>

	<Field label={m.recurrence_every()}>
		<div class="flex items-center gap-2">
			<Input
				type="number"
				min="1"
				name={`${name}.interval`}
				class="w-20"
				bind:value={form.interval}
			/>
			<span>
				{form.freq === "WEEKLY"
					? m.recurrence_unit_week({ count: every })
					: m.recurrence_unit_month({ count: every })}
			</span>
		</div>
	</Field>

	<div class="grid gap-3" hidden={form.freq !== "WEEKLY"}>
		<Field label={m.recurrence_on()} group>
			<div class="flex flex-wrap gap-x-4 gap-y-1">
				{#each weekdays as day (day)}
					<Checkbox
						name={`${name}.weekdays`}
						value={day}
						checked={form.weekdays.includes(day)}
						onchange={setWeekday}
					>
						{weekdayName[day]()}
					</Checkbox>
				{/each}
			</div>
		</Field>
	</div>

	<div class="grid gap-3 sm:grid-cols-2" hidden={form.freq !== "MONTHLY"}>
		<Field label={m.recurrence_week_of_month()} group>
			<div class="flex flex-wrap gap-2">
				<Select
					name={`${name}.ordinal`}
					aria-label={m.recurrence_week_of_month()}
					bind:value={form.ordinal}
				>
					{#each ordinals as code (code)}
						<option value={code}>{ordinalName[code]()}</option>
					{/each}
				</Select>
				<Select
					name={`${name}.weekday`}
					aria-label={m.recurrence_weekday_label()}
					bind:value={form.weekday}
				>
					{#each weekdays as day (day)}
						<option value={day}>{weekdayName[day]()}</option>
					{/each}
				</Select>
			</div>
		</Field>
	</div>

	<div class="grid gap-3 sm:grid-cols-2">
		<Field label={m.recurrence_starts()}>
			<DatePicker
				name={`${name}.date`}
				{today}
				bind:value={
					() => startDate, (date) => (form.date = date?.toString() ?? "")
				}
			/>
		</Field>
		<Field label={m.recurrence_time()}>
			<TimePicker
				name={`${name}.time`}
				bind:value={
					() => startTime,
					(time) =>
						(form.time = time?.toString({ smallestUnit: "minute" }) ?? "")
				}
			/>
		</Field>
	</div>

	<Field label={m.recurrence_ends()} group>
		<Radio name={`${name}.end`} value="never" bind:group={form.end}>
			{m.recurrence_end_never()}
		</Radio>
		<Radio name={`${name}.end`} value="until" bind:group={form.end}>
			{m.recurrence_end_until()}
		</Radio>
		<div class="grid gap-2 pl-6" hidden={form.end !== "until"}>
			<Field label={m.recurrence_until()}>
				<DatePicker
					name={`${name}.until`}
					{today}
					bind:value={
						() => untilDate, (date) => (form.until = date?.toString() ?? "")
					}
				/>
			</Field>
		</div>
		<Radio name={`${name}.end`} value="count" bind:group={form.end}>
			{m.recurrence_end_count()}
		</Radio>
		<div class="grid gap-2 pl-6" hidden={form.end !== "count"}>
			<Field label={m.recurrence_count()}>
				<Input
					type="number"
					min="1"
					name={`${name}.count`}
					class="w-24"
					bind:value={form.count}
				/>
			</Field>
		</div>
	</Field>

	<div class="grid gap-1" aria-live="polite">
		<p id={`${name}-preview`} class="text-sm font-medium">
			{m.recurrence_preview()}
		</p>
		{#if !preview.valid}
			<p>{m.recurrence_invalid()}</p>
		{:else if preview.items.length === 0}
			<p>{m.recurrence_none()}</p>
		{:else}
			<ol aria-labelledby={`${name}-preview`} class="list-decimal pl-6">
				{#each preview.items as item (item.toString())}
					<li>{m.recurrence_preview_item({ when: item })}</li>
				{/each}
			</ol>
		{/if}
	</div>
</div>
