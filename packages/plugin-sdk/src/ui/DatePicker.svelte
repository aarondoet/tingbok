<!--
	A date field: people type the date in the locale's short numeric form (German `24.12.2026`,
	English `12/24/2026`; ISO dates are accepted too) or pick it from a calendar. `value` is a
	`Temporal.PlainDate` (bindable); `min` and `max` bound it. With `name`, a hidden input sends the
	ISO date with the form. Rendered on the server and without JavaScript, the field is a plain text
	field taking an ISO date under `name`; the calendar needs JavaScript. `today` marks the current
	date and is where the calendar opens without a value (pass it from the server, which knows the
	time zone). Inside a `Field` it takes the field's id, description, invalid and required state.
-->
<script lang="ts">
	import { flushSync, onMount } from "svelte";
	import chooseLabel from "virtual:i18n/m/ui_date_picker_choose";
	import dayLabel from "virtual:i18n/m/ui_date_picker_day";
	import firstDayMessage from "virtual:i18n/m/ui_date_picker_first_day";
	import invalidMessage from "virtual:i18n/m/ui_date_picker_invalid";
	import monthLabel from "virtual:i18n/m/ui_date_picker_month";
	import nextLabel from "virtual:i18n/m/ui_date_picker_next_month";
	import numeric from "virtual:i18n/m/ui_date_picker_numeric";
	import previousLabel from "virtual:i18n/m/ui_date_picker_previous_month";
	import tooEarlyMessage from "virtual:i18n/m/ui_date_picker_too_early";
	import tooLateMessage from "virtual:i18n/m/ui_date_picker_too_late";
	import weekdayLong from "virtual:i18n/m/ui_date_picker_weekday_long";
	import weekdayShort from "virtual:i18n/m/ui_date_picker_weekday_short";
	import { Temporal } from "../time/index.ts";
	import {
		clampDate,
		dateOrder,
		isInRange,
		monthGrid,
		moveDate,
		parseDate,
		SAMPLE_DATE,
		type Weekday,
		weekdays,
	} from "./date-picker.ts";
	import { getFieldControl, joinIds } from "./field.ts";
	import Icon from "./Icon.svelte";
	import IconButton from "./IconButton.svelte";
	import {
		anchoredBelow,
		controlFrame,
		focusRing,
		layerFrame,
	} from "./styles.ts";
	import { cn } from "./utils.ts";

	type Props = {
		value?: Temporal.PlainDate;
		/** The form field name of the ISO date. */
		name?: string;
		min?: Temporal.PlainDate;
		max?: Temporal.PlainDate;
		today?: Temporal.PlainDate;
		id?: string;
		required?: boolean;
		disabled?: boolean;
		"aria-describedby"?: string;
		class?: string;
	};
	let {
		value = $bindable(),
		name,
		min,
		max,
		today,
		id,
		required,
		disabled,
		"aria-describedby": describedBy,
		class: className,
	}: Props = $props();
	const field = getFieldControl();
	const uid = $props.id();
	const anchor = `--date-picker-${uid}`;

	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});

	const firstDay = $derived(Number(firstDayMessage()) as Weekday);
	const order = $derived(dateOrder(numeric({ date: SAMPLE_DATE })));
	const format = (date: Temporal.PlainDate | undefined) =>
		date ? numeric({ date }) : "";

	/** The visible text; `undefined` while it shows `value` as formatted. */
	let typed = $state<string | undefined>();
	let problem = $state<"invalid" | "early" | "late" | undefined>();
	const text = $derived(
		typed ?? (mounted ? format(value) : (value?.toString() ?? "")),
	);
	const error = $derived(
		problem === "invalid"
			? invalidMessage({ example: numeric({ date: SAMPLE_DATE }) })
			: problem === "early"
				? tooEarlyMessage({ min: min! })
				: problem === "late"
					? tooLateMessage({ max: max! })
					: undefined,
	);

	let input: HTMLInputElement;
	$effect(() => {
		input.setCustomValidity(error ?? "");
	});

	function commit(date: Temporal.PlainDate | undefined) {
		value = date;
		typed = undefined;
		problem = undefined;
	}

	function oninput(event: Event & { currentTarget: HTMLInputElement }) {
		typed = event.currentTarget.value;
	}

	function onchange(event: Event & { currentTarget: HTMLInputElement }) {
		const entered = event.currentTarget.value;
		if (entered.trim() === "") return commit(undefined);
		const date = parseDate(entered, order);
		value = date && isInRange(date, min, max) ? date : undefined;
		problem = !date
			? "invalid"
			: min && Temporal.PlainDate.compare(date, min) < 0
				? "early"
				: max && Temporal.PlainDate.compare(date, max) > 0
					? "late"
					: undefined;
		typed = problem ? entered : undefined;
	}

	// The calendar.
	let layer: HTMLElement;
	let grid: HTMLElement;
	let focused = $state(Temporal.PlainDate.from("2000-01-01"));
	const shown = $derived(focused.toPlainYearMonth());
	const weeks = $derived(monthGrid(shown, firstDay));

	function focusDay() {
		grid
			.querySelector<HTMLElement>(`[data-date="${focused.toString()}"]`)
			?.focus();
	}

	/** Moves the focus to `date` (within the bounds), rendering its month first. */
	function show(date: Temporal.PlainDate) {
		focused = clampDate(date, min, max);
		flushSync();
		focusDay();
	}

	function ontoggle(event: ToggleEvent) {
		if (event.newState !== "open") return;
		show(value ?? today ?? min ?? max ?? Temporal.Now.plainDateISO());
	}

	function previousMonth() {
		focused = clampDate(focused.subtract({ months: 1 }), min, max);
	}

	function nextMonth() {
		focused = clampDate(focused.add({ months: 1 }), min, max);
	}

	function ongridkeydown(event: KeyboardEvent) {
		const rtl = getComputedStyle(grid).direction === "rtl";
		const key =
			rtl && event.key === "ArrowLeft"
				? "ArrowRight"
				: rtl && event.key === "ArrowRight"
					? "ArrowLeft"
					: event.key;
		const target = moveDate(focused, key, firstDay, event.shiftKey);
		if (!target) return;
		event.preventDefault();
		show(target);
	}

	function choose(event: MouseEvent & { currentTarget: HTMLElement }) {
		const date = Temporal.PlainDate.from(event.currentTarget.dataset.date!);
		if (!isInRange(date, min, max)) return;
		commit(date);
		layer.hidePopover();
		input.focus();
	}

	const dayButton = `inline-flex size-control items-center justify-center rounded text-sm pointer-coarse:size-touch ${focusRing}`;

	function dayClass(date: Temporal.PlainDate): string {
		const selected = value?.equals(date);
		const isToday = today?.equals(date);
		return cn(
			dayButton,
			selected
				? "bg-primary-700 font-semibold text-white hover:bg-primary-800"
				: "text-fg hover:bg-fg/10",
			isToday && !selected && "font-semibold underline underline-offset-2",
			!isInRange(date, min, max) &&
				"cursor-not-allowed text-muted line-through hover:bg-transparent",
		);
	}
</script>

<div class={cn("flex items-center gap-1", className)}>
	<input
		bind:this={input}
		id={id ?? field?.id}
		type="text"
		name={mounted ? undefined : name}
		value={text}
		pattern={mounted ? undefined : "\\d{4}-\\d{2}-\\d{2}"}
		autocomplete="off"
		inputmode={mounted ? "numeric" : undefined}
		required={required ?? field?.required}
		{disabled}
		aria-invalid={field?.invalid || error !== undefined || undefined}
		aria-describedby={joinIds(
			field?.describedBy,
			describedBy,
			error ? `${uid}-error` : undefined,
		)}
		class={`${controlFrame} min-w-0 flex-1`}
		{oninput}
		{onchange}
	/>
	<IconButton
		label={chooseLabel()}
		hidden={!mounted}
		{disabled}
		popovertarget={`${uid}-calendar`}
		aria-haspopup="dialog"
		style={`anchor-name: ${anchor};`}
	>
		{#snippet icon()}<Icon name="calendar" />{/snippet}
	</IconButton>
</div>
{#if name}<input
		type="hidden"
		{name}
		value={value?.toString() ?? ""}
		disabled={!mounted}
	/>{/if}
<p
	id={`${uid}-error`}
	hidden={!error}
	class="mt-0.5 text-xs text-danger-700 dark:text-danger-400"
>
	{error}
</p>
<div
	bind:this={layer}
	id={`${uid}-calendar`}
	popover="auto"
	role="dialog"
	aria-label={chooseLabel()}
	class={layerFrame}
	style={anchoredBelow(anchor)}
	{ontoggle}
>
	<div class="flex items-center justify-between gap-1">
		<IconButton
			label={previousLabel()}
			disabled={min !== undefined &&
				Temporal.PlainYearMonth.compare(shown, min.toPlainYearMonth()) <= 0}
			onclick={previousMonth}
		>
			{#snippet icon()}<Icon
					name="chevronLeft"
					class="rtl:-scale-x-100"
				/>{/snippet}
		</IconButton>
		<span id={`${uid}-month`} aria-live="polite" class="font-semibold">
			{monthLabel({ date: focused })}
		</span>
		<IconButton
			label={nextLabel()}
			disabled={max !== undefined &&
				Temporal.PlainYearMonth.compare(shown, max.toPlainYearMonth()) >= 0}
			onclick={nextMonth}
		>
			{#snippet icon()}<Icon
					name="chevronRight"
					class="rtl:-scale-x-100"
				/>{/snippet}
		</IconButton>
	</div>
	<table
		bind:this={grid}
		role="grid"
		aria-labelledby={`${uid}-month`}
		class="border-collapse"
		onkeydown={ongridkeydown}
	>
		<thead>
			<tr>
				{#each weekdays(firstDay) as day (day.dayOfWeek)}
					<th
						scope="col"
						abbr={weekdayLong({ date: day })}
						class="p-0 text-xs font-medium text-muted"
					>
						{weekdayShort({ date: day })}
					</th>
				{/each}
			</tr>
		</thead>
		<tbody>
			{#each weeks as week, index (`${shown.toString()}-${index}`)}
				<tr>
					{#each week as date, column (column)}
						{#if date}
							<td
								class="p-0 text-center"
								aria-selected={value?.equals(date) ?? false}
							>
								<button
									type="button"
									data-date={date.toString()}
									tabindex={date.equals(focused) ? 0 : -1}
									aria-label={dayLabel({ date })}
									aria-current={today?.equals(date) ? "date" : undefined}
									aria-disabled={!isInRange(date, min, max) || undefined}
									class={dayClass(date)}
									onclick={choose}
								>
									{date.day}
								</button>
							</td>
						{:else}
							<td class="p-0"></td>
						{/if}
					{/each}
				</tr>
			{/each}
		</tbody>
	</table>
</div>
