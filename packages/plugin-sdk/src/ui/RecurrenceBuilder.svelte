<!--
	The recurrence builder: a repeat (daily, weekly, monthly or yearly, every few of them, on chosen
	weekdays, on a weekday of the month or on the same day of it), a start date and time, and an end. Every field is a
	native form control named `${name}.…`, so a form sends the fields without JavaScript and the
	server builds the rule with `recurrenceFromForm`. The preview lists the first five occurrences
	from the start (with JavaScript, and in the server's output for the form's initial values).

	A form that asks for the start itself sets `startFields` to false and keeps `form` in step with
	`moveRecurrenceForm`; with `allDay` the preview shows days only.
-->
<script lang="ts">
	import countLabel from "virtual:i18n/m/ui_recurrence_count";
	import dailyLabel from "virtual:i18n/m/ui_recurrence_daily";
	import endCountLabel from "virtual:i18n/m/ui_recurrence_end_count";
	import endNeverLabel from "virtual:i18n/m/ui_recurrence_end_never";
	import endUntilLabel from "virtual:i18n/m/ui_recurrence_end_until";
	import endsLabel from "virtual:i18n/m/ui_recurrence_ends";
	import everyLabel from "virtual:i18n/m/ui_recurrence_every";
	import invalidLabel from "virtual:i18n/m/ui_recurrence_invalid";
	import monthlyLabel from "virtual:i18n/m/ui_recurrence_monthly";
	import noneLabel from "virtual:i18n/m/ui_recurrence_none";
	import onLabel from "virtual:i18n/m/ui_recurrence_on";
	import ordinal1Label from "virtual:i18n/m/ui_recurrence_ordinal_1";
	import ordinal2Label from "virtual:i18n/m/ui_recurrence_ordinal_2";
	import ordinal3Label from "virtual:i18n/m/ui_recurrence_ordinal_3";
	import ordinal4Label from "virtual:i18n/m/ui_recurrence_ordinal_4";
	import ordinal5Label from "virtual:i18n/m/ui_recurrence_ordinal_5";
	import ordinalDayLabel from "virtual:i18n/m/ui_recurrence_ordinal_day";
	import ordinalLastLabel from "virtual:i18n/m/ui_recurrence_ordinal_last";
	import previewLabel from "virtual:i18n/m/ui_recurrence_preview";
	import previewDayLabel from "virtual:i18n/m/ui_recurrence_preview_day";
	import previewItemLabel from "virtual:i18n/m/ui_recurrence_preview_item";
	import repeatsLabel from "virtual:i18n/m/ui_recurrence_repeats";
	import startsLabel from "virtual:i18n/m/ui_recurrence_starts";
	import timeLabel from "virtual:i18n/m/ui_recurrence_time";
	import unitDayLabel from "virtual:i18n/m/ui_recurrence_unit_day";
	import unitMonthLabel from "virtual:i18n/m/ui_recurrence_unit_month";
	import unitWeekLabel from "virtual:i18n/m/ui_recurrence_unit_week";
	import unitYearLabel from "virtual:i18n/m/ui_recurrence_unit_year";
	import untilLabel from "virtual:i18n/m/ui_recurrence_until";
	import weekOfMonthLabel from "virtual:i18n/m/ui_recurrence_week_of_month";
	import weekdayFrLabel from "virtual:i18n/m/ui_recurrence_weekday_fr";
	import weekdayLabelLabel from "virtual:i18n/m/ui_recurrence_weekday_label";
	import weekdayMoLabel from "virtual:i18n/m/ui_recurrence_weekday_mo";
	import weekdaySaLabel from "virtual:i18n/m/ui_recurrence_weekday_sa";
	import weekdaySuLabel from "virtual:i18n/m/ui_recurrence_weekday_su";
	import weekdayThLabel from "virtual:i18n/m/ui_recurrence_weekday_th";
	import weekdayTuLabel from "virtual:i18n/m/ui_recurrence_weekday_tu";
	import weekdayWeLabel from "virtual:i18n/m/ui_recurrence_weekday_we";
	import weeklyLabel from "virtual:i18n/m/ui_recurrence_weekly";
	import yearlyLabel from "virtual:i18n/m/ui_recurrence_yearly";
	import {
		firstOccurrences,
		type Frequency,
		parseRecurrence,
		type RecurrenceForm,
		recurrenceFromForm,
		type Weekday,
	} from "../recurrence/index.ts";
	import { Temporal } from "../time/index.ts";
	import Checkbox from "./Checkbox.svelte";
	import DatePicker from "./DatePicker.svelte";
	import Field from "./Field.svelte";
	import Input from "./Input.svelte";
	import Radio from "./Radio.svelte";
	import Select from "./Select.svelte";
	import TimePicker from "./TimePicker.svelte";

	type Props = {
		form: RecurrenceForm;
		/** The prefix of the field names (`recurrence.freq`, `recurrence.interval`, …). */
		name?: string;
		/** Names a field for the form, from its path; the path by default. */
		named?: (path: string) => string;
		/** Today's date, from the server (it knows the time zone); the calendar opens there. */
		today?: Temporal.PlainDate;
		/** The repeats to choose from, in the order of the options. */
		frequencies?: readonly Frequency[];
		/** Whether the builder asks for the start date and time. */
		startFields?: boolean;
		/** Whether the dates are whole days. */
		allDay?: boolean;
	};
	let {
		form = $bindable(),
		name = "recurrence",
		today,
		named = (path: string) => path,
		frequencies = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"],
		startFields = true,
		allDay = false,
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
		MO: weekdayMoLabel,
		TU: weekdayTuLabel,
		WE: weekdayWeLabel,
		TH: weekdayThLabel,
		FR: weekdayFrLabel,
		SA: weekdaySaLabel,
		SU: weekdaySuLabel,
	};

	const frequencyName: Record<Frequency, () => string> = {
		DAILY: dailyLabel,
		WEEKLY: weeklyLabel,
		MONTHLY: monthlyLabel,
		YEARLY: yearlyLabel,
	};
	const unitName: Record<Frequency, (input: { count: number }) => string> = {
		DAILY: unitDayLabel,
		WEEKLY: unitWeekLabel,
		MONTHLY: unitMonthLabel,
		YEARLY: unitYearLabel,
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
	<Field label={repeatsLabel()} group>
		{#each frequencies as freq (freq)}
			<Radio
				name={named(`${name}.freq`)}
				value={freq}
				group={form.freq}
				onchange={setFreq}
			>
				{frequencyName[freq]()}
			</Radio>
		{/each}
	</Field>

	<Field label={everyLabel()}>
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
				{unitName[form.freq]({ count: every })}
			</span>
		</div>
	</Field>

	<div class="grid gap-3" hidden={form.freq !== "WEEKLY"}>
		<Field label={onLabel()} group>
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
		<Field label={weekOfMonthLabel()} group>
			<div class="flex flex-wrap gap-2">
				<Select
					name={named(`${name}.ordinal`)}
					aria-label={weekOfMonthLabel()}
					value={form.ordinal}
					onchange={setOrdinal}
				>
					<option value="1">{ordinal1Label()}</option>
					<option value="2">{ordinal2Label()}</option>
					<option value="3">{ordinal3Label()}</option>
					<option value="4">{ordinal4Label()}</option>
					<option value="5">{ordinal5Label()}</option>
					<option value="-1">{ordinalLastLabel()}</option>
					<option value="day">{ordinalDayLabel()}</option>
				</Select>
				<Select
					class={form.ordinal === "day" ? "hidden" : ""}
					name={named(`${name}.weekday`)}
					aria-label={weekdayLabelLabel()}
					value={form.weekday}
					onchange={setMonthWeekday}
				>
					<option value="MO">{weekdayMoLabel()}</option>
					<option value="TU">{weekdayTuLabel()}</option>
					<option value="WE">{weekdayWeLabel()}</option>
					<option value="TH">{weekdayThLabel()}</option>
					<option value="FR">{weekdayFrLabel()}</option>
					<option value="SA">{weekdaySaLabel()}</option>
					<option value="SU">{weekdaySuLabel()}</option>
				</Select>
			</div>
		</Field>
	</div>

	{#if startFields}
		<div class="grid gap-3 sm:grid-cols-2">
			<Field label={startsLabel()}>
				<DatePicker
					name={named(`${name}.date`)}
					{today}
					bind:value={startDateValue, setStartDate}
				/>
			</Field>
			<Field label={timeLabel()}>
				<TimePicker
					name={named(`${name}.time`)}
					bind:value={startTimeValue, setStartTime}
				/>
			</Field>
		</div>
	{/if}

	<Field label={endsLabel()} group>
		<Radio
			name={named(`${name}.end`)}
			value="never"
			group={form.end}
			onchange={setEnd}
		>
			{endNeverLabel()}
		</Radio>
		<Radio
			name={named(`${name}.end`)}
			value="until"
			group={form.end}
			onchange={setEnd}
		>
			{endUntilLabel()}
		</Radio>
		<div class="grid gap-2 pl-6" hidden={form.end !== "until"}>
			<Field label={untilLabel()}>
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
			{endCountLabel()}
		</Radio>
		<div class="grid gap-2 pl-6" hidden={form.end !== "count"}>
			<Field label={countLabel()}>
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
			{previewLabel()}
		</p>
		<!-- Every outcome is in the markup; `hidden` shows the one that applies. -->
		<p hidden={preview.status !== "invalid"}>{invalidLabel()}</p>
		<p hidden={preview.status !== "none"}>{noneLabel()}</p>
		<ol
			aria-labelledby={`${name}-preview`}
			class="list-decimal pl-6"
			hidden={preview.status !== "items"}
		>
			{#each preview.items as item (item.toString())}
				<li>
					{allDay
						? previewDayLabel({ day: item.toPlainDate() })
						: previewItemLabel({ when: item })}
				</li>
			{/each}
		</ol>
	</div>
</div>
