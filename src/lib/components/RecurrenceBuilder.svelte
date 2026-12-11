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
	import type { FieldNamer } from "#lib/remote/field-names.ts";
	import {
		type RecurrenceForm,
		recurrenceFromForm,
	} from "#lib/time/recurrence-form.ts";
	import {
		firstOccurrences,
		type Frequency,
		parseRecurrence,
		type Weekday,
	} from "#lib/time/recurrence.ts";
	import { Temporal } from "#lib/time/temporal.ts";

	type Props = {
		form: RecurrenceForm;
		/** The prefix of the field names (`recurrence.freq`, `recurrence.interval`, …). */
		name?: string;
		/** Names a field for the form (see `FieldNamer`); the path by default. */
		named?: FieldNamer;
		/** Today's date, from the server (it knows the time zone); the calendar opens there. */
		today?: Temporal.PlainDate;
	};
	let {
		form = $bindable(),
		name = "recurrence",
		today,
		named = (path: string) => path,
	}: Props = $props();

	type Preview = {
		status: "invalid" | "none" | "items";
		items: Temporal.PlainDateTime[];
	};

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

	/** The first five occurrences, or `invalid` when the fields do not form a rule. */
	const preview = $derived.by((): Preview => {
		try {
			const items = firstOccurrences(
				parseRecurrence(recurrenceFromForm(form)),
				5,
			);
			return { status: items.length === 0 ? "none" : "items", items };
		} catch {
			return { status: "invalid", items: [] };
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

	/**
	 * Changes some fields of the form. The form object is replaced rather than changed in place, so
	 * the parent's bound `form` is updated too.
	 */
	function update(changes: Partial<RecurrenceForm>) {
		form = { ...form, ...changes };
	}

	/** The value of the control that fired the event. */
	function valueOf(event: Event): string {
		return (event.currentTarget as HTMLInputElement | HTMLSelectElement).value;
	}

	function setFreq(event: Event) {
		update({ freq: valueOf(event) as Frequency });
	}

	function setEnd(event: Event) {
		update({ end: valueOf(event) as RecurrenceForm["end"] });
	}

	function setEvery(event: Event) {
		update({ interval: valueOf(event) });
	}

	function setCount(event: Event) {
		update({ count: valueOf(event) });
	}

	function setOrdinal(event: Event) {
		update({ ordinal: valueOf(event) });
	}

	function setMonthWeekday(event: Event) {
		update({ weekday: valueOf(event) as Weekday });
	}

	// The date and time pickers bind to the form's strings through these named functions.
	function startDateValue() {
		return startDate;
	}

	function setStartDate(date: Temporal.PlainDate | undefined) {
		update({ date: date?.toString() ?? "" });
	}

	function startTimeValue() {
		return startTime;
	}

	function setStartTime(time: Temporal.PlainTime | undefined) {
		update({ time: time?.toString({ smallestUnit: "minute" }) ?? "" });
	}

	function untilValue() {
		return untilDate;
	}

	function setUntil(date: Temporal.PlainDate | undefined) {
		update({ until: date?.toString() ?? "" });
	}

	/** A weekday checkbox changed: its value is the weekday's code. */
	function setWeekday(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const day = input.value as Weekday;
		update({
			weekdays: input.checked
				? weekdays.filter(
						(code) => code === day || form.weekdays.includes(code),
					)
				: form.weekdays.filter((code) => code !== day),
		});
	}
</script>

<div class="grid gap-3">
	<Field label={m.recurrence_repeats()} group>
		<Radio
			name={named(`${name}.freq`)}
			value="WEEKLY"
			group={form.freq}
			onchange={setFreq}
		>
			{m.recurrence_weekly()}
		</Radio>
		<Radio
			name={named(`${name}.freq`)}
			value="MONTHLY"
			group={form.freq}
			onchange={setFreq}
		>
			{m.recurrence_monthly()}
		</Radio>
	</Field>

	<Field label={m.recurrence_every()}>
		<div class="flex items-center gap-2">
			<Input
				type="number"
				min="1"
				name={named(`${name}.interval`)}
				class="w-20"
				value={form.interval}
				oninput={setEvery}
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
						name={named(`${name}.weekdays[]`)}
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
					name={named(`${name}.ordinal`)}
					aria-label={m.recurrence_week_of_month()}
					value={form.ordinal}
					onchange={setOrdinal}
				>
					<option value="1">{m.recurrence_ordinal_1()}</option>
					<option value="2">{m.recurrence_ordinal_2()}</option>
					<option value="3">{m.recurrence_ordinal_3()}</option>
					<option value="4">{m.recurrence_ordinal_4()}</option>
					<option value="5">{m.recurrence_ordinal_5()}</option>
					<option value="-1">{m.recurrence_ordinal_last()}</option>
				</Select>
				<Select
					name={named(`${name}.weekday`)}
					aria-label={m.recurrence_weekday_label()}
					value={form.weekday}
					onchange={setMonthWeekday}
				>
					<option value="MO">{m.recurrence_weekday_mo()}</option>
					<option value="TU">{m.recurrence_weekday_tu()}</option>
					<option value="WE">{m.recurrence_weekday_we()}</option>
					<option value="TH">{m.recurrence_weekday_th()}</option>
					<option value="FR">{m.recurrence_weekday_fr()}</option>
					<option value="SA">{m.recurrence_weekday_sa()}</option>
					<option value="SU">{m.recurrence_weekday_su()}</option>
				</Select>
			</div>
		</Field>
	</div>

	<div class="grid gap-3 sm:grid-cols-2">
		<Field label={m.recurrence_starts()}>
			<DatePicker
				name={named(`${name}.date`)}
				{today}
				bind:value={startDateValue, setStartDate}
			/>
		</Field>
		<Field label={m.recurrence_time()}>
			<TimePicker
				name={named(`${name}.time`)}
				bind:value={startTimeValue, setStartTime}
			/>
		</Field>
	</div>

	<Field label={m.recurrence_ends()} group>
		<Radio
			name={named(`${name}.end`)}
			value="never"
			group={form.end}
			onchange={setEnd}
		>
			{m.recurrence_end_never()}
		</Radio>
		<Radio
			name={named(`${name}.end`)}
			value="until"
			group={form.end}
			onchange={setEnd}
		>
			{m.recurrence_end_until()}
		</Radio>
		<div class="grid gap-2 pl-6" hidden={form.end !== "until"}>
			<Field label={m.recurrence_until()}>
				<DatePicker
					name={named(`${name}.until`)}
					{today}
					bind:value={untilValue, setUntil}
				/>
			</Field>
		</div>
		<Radio
			name={named(`${name}.end`)}
			value="count"
			group={form.end}
			onchange={setEnd}
		>
			{m.recurrence_end_count()}
		</Radio>
		<div class="grid gap-2 pl-6" hidden={form.end !== "count"}>
			<Field label={m.recurrence_count()}>
				<Input
					type="number"
					min="1"
					name={named(`${name}.count`)}
					class="w-24"
					value={form.count}
					oninput={setCount}
				/>
			</Field>
		</div>
	</Field>

	<div class="grid gap-1" aria-live="polite">
		<p id={`${name}-preview`} class="text-sm font-medium">
			{m.recurrence_preview()}
		</p>
		<!-- Every outcome is in the markup; `hidden` shows the one that applies. -->
		<p hidden={preview.status !== "invalid"}>{m.recurrence_invalid()}</p>
		<p hidden={preview.status !== "none"}>{m.recurrence_none()}</p>
		<ol
			aria-labelledby={`${name}-preview`}
			class="list-decimal pl-6"
			hidden={preview.status !== "items"}
		>
			{#each preview.items as item (item.toString())}
				<li>{m.recurrence_preview_item({ when: item })}</li>
			{/each}
		</ol>
	</div>
</div>
