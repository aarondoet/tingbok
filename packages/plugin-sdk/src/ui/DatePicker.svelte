<!--
	A date field: people type the date in the locale's short numeric form (German `24.12.2026`,
	English `12/24/2026`; ISO dates are accepted too) or pick it from a calendar. `value` is a
	`Temporal.PlainDate` (bindable); `min` and `max` bound it. With `name`, the form sends the ISO
	date. The calendar shows the days of a month; its heading switches to the months of the year and
	then to a page of twelve years, and its "Today" button goes back to today. `today` marks the
	current date and is where the calendar opens without a value (pass it from the server, which
	knows the time zone). Without JavaScript the browser's own date field (`<input type="date">`)
	takes its place: CSS shows one or the other, and the native field, kept in sync, is always the
	one that sends the value. Inside a `Field` it takes the field's id, description, invalid and
	required state.
-->
<script lang="ts">
	import { flushSync, onMount } from "svelte";
	import chooseLabel from "virtual:i18n/m/ui_date_picker_choose";
	import dayLabel from "virtual:i18n/m/ui_date_picker_day";
	import firstDayMessage from "virtual:i18n/m/ui_date_picker_first_day";
	import invalidMessage from "virtual:i18n/m/ui_date_picker_invalid";
	import monthLabel from "virtual:i18n/m/ui_date_picker_month";
	import monthShort from "virtual:i18n/m/ui_date_picker_month_short";
	import nextMonthLabel from "virtual:i18n/m/ui_date_picker_next_month";
	import nextYearLabel from "virtual:i18n/m/ui_date_picker_next_year";
	import nextYearsLabel from "virtual:i18n/m/ui_date_picker_next_years";
	import numeric from "virtual:i18n/m/ui_date_picker_numeric";
	import previousMonthLabel from "virtual:i18n/m/ui_date_picker_previous_month";
	import previousYearLabel from "virtual:i18n/m/ui_date_picker_previous_year";
	import previousYearsLabel from "virtual:i18n/m/ui_date_picker_previous_years";
	import showMonthsLabel from "virtual:i18n/m/ui_date_picker_show_months";
	import showYearsLabel from "virtual:i18n/m/ui_date_picker_show_years";
	import todayLabel from "virtual:i18n/m/ui_date_picker_today";
	import tooEarlyMessage from "virtual:i18n/m/ui_date_picker_too_early";
	import tooLateMessage from "virtual:i18n/m/ui_date_picker_too_late";
	import weekdayLong from "virtual:i18n/m/ui_date_picker_weekday_long";
	import weekdayShort from "virtual:i18n/m/ui_date_picker_weekday_short";
	import yearLabel from "virtual:i18n/m/ui_date_picker_year";
	import yearsLabel from "virtual:i18n/m/ui_date_picker_years";
	import { Temporal } from "../time/index.ts";
	import {
		type CalendarView,
		clampDate,
		dateOrder,
		isInRange,
		isMonthInRange,
		isYearInRange,
		monthGrid,
		moveDate,
		moveInGrid,
		parseDate,
		SAMPLE_DATE,
		type Weekday,
		weekdays,
		yearPageStart,
		YEARS_PER_PAGE,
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
	const text = $derived(typed ?? format(value));
	const error = $derived(
		problem === "invalid"
			? invalidMessage({ example: numeric({ date: SAMPLE_DATE }) })
			: problem === "early"
				? tooEarlyMessage({ min: min! })
				: problem === "late"
					? tooLateMessage({ max: max! })
					: undefined,
	);
	const describedByIds = $derived(
		joinIds(
			field?.describedBy,
			describedBy,
			error ? `${uid}-error` : undefined,
		),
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

	/** The browser's date field changed (it is hidden with JavaScript, but autofill may reach it). */
	function onnativeinput(event: Event & { currentTarget: HTMLInputElement }) {
		const entered = event.currentTarget.value;
		commit(entered ? Temporal.PlainDate.from(entered) : undefined);
	}

	// The calendar.
	let layer: HTMLElement;
	let view = $state<CalendarView>("days");
	let focused = $state(Temporal.PlainDate.from("2000-01-01"));
	const shown = $derived(focused.toPlainYearMonth());
	const weeks = $derived(monthGrid(shown, firstDay));
	const pageStart = $derived(yearPageStart(focused.year));
	const current = $derived(today ?? Temporal.Now.plainDateISO());

	/** A date in each month of the focused year, keeping the focused day where it can. */
	const months = $derived(
		Array.from({ length: 12 }, (_, i) => focused.with({ month: i + 1 })),
	);
	/** A date in each year of the page. */
	const years = $derived(
		Array.from({ length: YEARS_PER_PAGE }, (_, i) =>
			focused.with({ year: pageStart + i }),
		),
	);
	const rows = <T,>(cells: T[]) =>
		Array.from({ length: cells.length / 3 }, (_, i) =>
			cells.slice(i * 3, i * 3 + 3),
		);

	const heading = $derived(
		view === "days"
			? monthLabel({ date: focused })
			: view === "months"
				? yearLabel({ date: focused })
				: yearsLabel({ from: years[0]!, to: years.at(-1)! }),
	);

	function focusCell() {
		layer
			.querySelector<HTMLElement>(
				'[role="grid"]:not([hidden]) button[tabindex="0"]',
			)
			?.focus();
	}

	/** Moves the focus to `date` (within the bounds) in `next`, rendering it first. */
	function show(date: Temporal.PlainDate, next: CalendarView = view) {
		view = next;
		focused = clampDate(date, min, max);
		flushSync();
		focusCell();
	}

	function ontoggle(event: ToggleEvent) {
		if (event.newState !== "open") return;
		show(value ?? today ?? min ?? max ?? Temporal.Now.plainDateISO(), "days");
	}

	const page = $derived(
		view === "days"
			? { months: 1 }
			: view === "months"
				? { years: 1 }
				: { years: YEARS_PER_PAGE },
	);
	const atStart = $derived(
		min !== undefined &&
			(view === "days"
				? Temporal.PlainYearMonth.compare(shown, min.toPlainYearMonth()) <= 0
				: view === "months"
					? focused.year <= min.year
					: pageStart <= min.year),
	);
	const atEnd = $derived(
		max !== undefined &&
			(view === "days"
				? Temporal.PlainYearMonth.compare(shown, max.toPlainYearMonth()) >= 0
				: view === "months"
					? focused.year >= max.year
					: pageStart + YEARS_PER_PAGE - 1 >= max.year),
	);

	function previous() {
		focused = clampDate(focused.subtract(page), min, max);
	}

	function next() {
		focused = clampDate(focused.add(page), min, max);
	}

	function zoomOut() {
		show(focused, view === "days" ? "months" : "years");
	}

	function goToToday() {
		show(current, "days");
	}

	function ongridkeydown(event: KeyboardEvent) {
		const grid = event.currentTarget as HTMLElement;
		const rtl = getComputedStyle(grid).direction === "rtl";
		const key =
			rtl && event.key === "ArrowLeft"
				? "ArrowRight"
				: rtl && event.key === "ArrowRight"
					? "ArrowLeft"
					: event.key;
		const target =
			view === "days"
				? moveDate(focused, key, firstDay, event.shiftKey)
				: moveInGrid(view, focused, key);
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

	function chooseMonth(event: MouseEvent & { currentTarget: HTMLElement }) {
		const month = Temporal.PlainYearMonth.from(
			event.currentTarget.dataset.month!,
		);
		if (!isMonthInRange(month, min, max)) return;
		show(focused.with({ year: month.year, month: month.month }), "days");
	}

	function chooseYear(event: MouseEvent & { currentTarget: HTMLElement }) {
		const year = Number(event.currentTarget.dataset.year);
		if (!isYearInRange(year, min, max)) return;
		show(focused.with({ year }), "months");
	}

	const cellButton = `inline-flex items-center justify-center rounded text-sm ${focusRing}`;

	/** The look of a cell: chosen, today (a ring as well as bold text), out of bounds. */
	function cellClass(
		size: string,
		selected: boolean,
		isToday: boolean,
		enabled: boolean,
	): string {
		return cn(
			cellButton,
			size,
			selected
				? "bg-primary-700 font-semibold text-white hover:bg-primary-800"
				: "text-fg hover:bg-fg/10",
			isToday &&
				(selected
					? "ring-2 ring-primary-300 ring-offset-1 ring-offset-surface dark:ring-primary-500"
					: "font-semibold text-primary-700 ring-1 ring-primary-700 ring-inset dark:text-primary-400 dark:ring-primary-400"),
			!enabled &&
				"cursor-not-allowed text-muted line-through hover:bg-transparent",
		);
	}

	const daySize = "size-control pointer-coarse:size-touch";
	const wideSize = "h-control w-16 pointer-coarse:h-touch";
</script>

<div class={cn("flex items-center gap-1 noscript:hidden", className)}>
	<input
		bind:this={input}
		id={mounted ? (id ?? field?.id) : undefined}
		type="text"
		value={text}
		autocomplete="off"
		inputmode="numeric"
		required={required ?? field?.required}
		{disabled}
		aria-invalid={field?.invalid || error !== undefined || undefined}
		aria-describedby={describedByIds}
		class={`${controlFrame} min-w-0 flex-1`}
		{oninput}
		{onchange}
	/>
	<IconButton
		label={chooseLabel()}
		{disabled}
		popovertarget={`${uid}-calendar`}
		aria-haspopup="dialog"
		style={`anchor-name: ${anchor};`}
	>
		{#snippet icon()}<Icon name="calendar" />{/snippet}
	</IconButton>
</div>
<!-- Without JavaScript: the browser's own date field. With it: hidden, kept in sync, sends the value. -->
<input
	type="date"
	id={mounted ? undefined : (id ?? field?.id)}
	{name}
	value={value?.toString() ?? ""}
	min={min?.toString()}
	max={max?.toString()}
	required={mounted ? undefined : (required ?? field?.required)}
	disabled={mounted ? undefined : disabled}
	aria-invalid={field?.invalid || undefined}
	aria-describedby={describedByIds}
	class={cn(controlFrame, "not-noscript:hidden", className)}
	oninput={onnativeinput}
/>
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
	class={`${layerFrame} flex-col gap-1.5 [&:popover-open]:flex`}
	style={anchoredBelow(anchor)}
	{ontoggle}
>
	<div class="flex items-center justify-between gap-1">
		<IconButton
			label={view === "days"
				? previousMonthLabel()
				: view === "months"
					? previousYearLabel()
					: previousYearsLabel()}
			disabled={atStart}
			onclick={previous}
		>
			{#snippet icon()}<Icon
					name="chevronLeft"
					class="rtl:-scale-x-100"
				/>{/snippet}
		</IconButton>
		<span hidden={view !== "years"} class="px-2 font-semibold">{heading}</span>
		<button
			type="button"
			hidden={view === "years"}
			aria-label={view === "days"
				? showMonthsLabel({ date: focused })
				: showYearsLabel({ date: focused })}
			class={`inline-flex min-h-control items-center gap-1 rounded px-2 font-semibold hover:bg-fg/10 pointer-coarse:min-h-touch ${focusRing}`}
			onclick={zoomOut}
		>
			<span>{heading}</span>
			<Icon name="chevronDown" class="size-3" />
		</button>
		<IconButton
			label={view === "days"
				? nextMonthLabel()
				: view === "months"
					? nextYearLabel()
					: nextYearsLabel()}
			disabled={atEnd}
			onclick={next}
		>
			{#snippet icon()}<Icon
					name="chevronRight"
					class="rtl:-scale-x-100"
				/>{/snippet}
		</IconButton>
	</div>
	<span aria-live="polite" class="sr-only">{heading}</span>
	<table
		role="grid"
		hidden={view !== "days"}
		aria-label={monthLabel({ date: focused })}
		class="border-separate border-spacing-0.5"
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
									aria-current={current.equals(date) ? "date" : undefined}
									aria-disabled={!isInRange(date, min, max) || undefined}
									class={cellClass(
										daySize,
										value?.equals(date) ?? false,
										current.equals(date),
										isInRange(date, min, max),
									)}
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
	<table
		role="grid"
		hidden={view !== "months"}
		aria-label={yearLabel({ date: focused })}
		class="border-separate border-spacing-1"
		onkeydown={ongridkeydown}
	>
		<tbody>
			{#each rows(months) as row, index (index)}
				<tr>
					{#each row as date (date.month)}
						{const month = $derived(date.toPlainYearMonth())}
						{const isCurrent = $derived(
							current.toPlainYearMonth().equals(month),
						)}
						{const selected = $derived(
							value?.toPlainYearMonth().equals(month) ?? false,
						)}
						<td class="p-0" aria-selected={selected}>
							<button
								type="button"
								data-month={month.toString()}
								tabindex={date.month === focused.month ? 0 : -1}
								aria-current={isCurrent ? "date" : undefined}
								aria-disabled={!isMonthInRange(month, min, max) || undefined}
								class={cellClass(
									wideSize,
									selected,
									isCurrent,
									isMonthInRange(month, min, max),
								)}
								onclick={chooseMonth}
							>
								{monthShort({ date })}
							</button>
						</td>
					{/each}
				</tr>
			{/each}
		</tbody>
	</table>
	<table
		role="grid"
		hidden={view !== "years"}
		aria-label={yearsLabel({ from: years[0]!, to: years.at(-1)! })}
		class="border-separate border-spacing-1"
		onkeydown={ongridkeydown}
	>
		<tbody>
			{#each rows(years) as row, index (index)}
				<tr>
					{#each row as date (date.year)}
						{const selected = $derived(value?.year === date.year)}
						<td class="p-0" aria-selected={selected}>
							<button
								type="button"
								data-year={date.year}
								tabindex={date.year === focused.year ? 0 : -1}
								aria-current={current.year === date.year ? "date" : undefined}
								aria-disabled={!isYearInRange(date.year, min, max) || undefined}
								class={cellClass(
									wideSize,
									selected,
									current.year === date.year,
									isYearInRange(date.year, min, max),
								)}
								onclick={chooseYear}
							>
								{yearLabel({ date })}
							</button>
						</td>
					{/each}
				</tr>
			{/each}
		</tbody>
	</table>
	<div class="flex justify-end border-t border-border pt-1.5">
		<button
			type="button"
			disabled={!isInRange(current, min, max)}
			class={`inline-flex min-h-control items-center rounded px-2 text-sm font-medium text-primary-700 hover:bg-fg/10 disabled:cursor-not-allowed disabled:opacity-60 dark:text-primary-400 pointer-coarse:min-h-touch ${focusRing}`}
			onclick={goToToday}
		>
			{todayLabel()}
		</button>
	</div>
</div>
