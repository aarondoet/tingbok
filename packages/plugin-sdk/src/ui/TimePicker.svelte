<!--
	A time field: people type the time in the locale's form (`14:30`, `2:30 PM`; also `1430`, `9`)
	or pick it from a list of times every `step` minutes (default 30). `value` is a
	`Temporal.PlainTime` (bindable), a wall-clock time; `min` and `max` bound it. With `name`, the
	form sends `HH:MM`. The list opens on the chosen time, or else on the current one, which it
	marks; its "Now" button goes back there. The current time is `now`, or else the clock's in
	`timeZone` (the zone the server resolved), or else the browser's. Without JavaScript the
	browser's own time field (`<input type="time">`) takes its place: CSS shows one or the other,
	and the native field, kept in sync, is always the one that sends the value.
	With `date` and `timeZone`, it explains a time that the clocks skip that day (and what it
	becomes) or that occurs twice (the first counts); the value stays as typed. Inside a `Field` it
	takes the field's id, description, invalid and required state.
-->
<script lang="ts">
	import { flushSync, onMount } from "svelte";
	import ambiguousMessage from "virtual:i18n/m/ui_time_picker_ambiguous";
	import chooseLabel from "virtual:i18n/m/ui_time_picker_choose";
	import gapMessage from "virtual:i18n/m/ui_time_picker_gap";
	import invalidMessage from "virtual:i18n/m/ui_time_picker_invalid";
	import nowLabel from "virtual:i18n/m/ui_time_picker_now";
	import numeric from "virtual:i18n/m/ui_time_picker_numeric";
	import tooEarlyMessage from "virtual:i18n/m/ui_time_picker_too_early";
	import tooLateMessage from "virtual:i18n/m/ui_time_picker_too_late";
	import { Temporal } from "../time/index.ts";
	import { getFieldControl, joinIds } from "./field.ts";
	import Icon from "./Icon.svelte";
	import IconButton from "./IconButton.svelte";
	import {
		anchoredBelow,
		controlFrame,
		focusRing,
		layerFrame,
	} from "./styles.ts";
	import {
		clockIssue,
		dayPeriods,
		isTimeInRange,
		parseTime,
		timeSlots,
	} from "./time-picker.ts";
	import { cn } from "./utils.ts";

	type Props = {
		value?: Temporal.PlainTime;
		/** The form field name of the time (`HH:MM`). */
		name?: string;
		min?: Temporal.PlainTime;
		max?: Temporal.PlainTime;
		/** Minutes between the times in the list. */
		step?: number;
		/** The day the time is on, to explain clock changes (with `timeZone`). */
		date?: Temporal.PlainDate;
		timeZone?: string;
		/** The current time (for tests, or from the server); else the clock's. */
		now?: Temporal.PlainTime;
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
		step = 30,
		date,
		timeZone,
		now,
		id,
		required,
		disabled,
		"aria-describedby": describedBy,
		class: className,
	}: Props = $props();
	const field = getFieldControl();
	const uid = $props.id();
	const anchor = `--time-picker-${uid}`;
	const SAMPLE = Temporal.PlainTime.from("13:45");

	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});

	const iso = (time: Temporal.PlainTime | undefined) =>
		time?.toString({ smallestUnit: "minute" }) ?? "";
	const format = (time: Temporal.PlainTime | undefined) =>
		time ? numeric({ time }) : "";
	const periods = $derived(
		dayPeriods(
			numeric({ time: Temporal.PlainTime.from("01:00") }),
			numeric({ time: Temporal.PlainTime.from("13:00") }),
		),
	);

	let typed = $state<string | undefined>();
	let problem = $state<"invalid" | "early" | "late" | undefined>();
	const text = $derived(typed ?? format(value));
	const error = $derived(
		problem === "invalid"
			? invalidMessage({ example: numeric({ time: SAMPLE }) })
			: problem === "early"
				? tooEarlyMessage({ min: min! })
				: problem === "late"
					? tooLateMessage({ max: max! })
					: undefined,
	);
	const issue = $derived(
		value && date && timeZone ? clockIssue(date, value, timeZone) : undefined,
	);
	const hint = $derived(
		issue?.kind === "gap"
			? gapMessage({ time: issue.becomes })
			: issue?.kind === "ambiguous"
				? ambiguousMessage()
				: undefined,
	);

	const describedByIds = $derived(
		joinIds(
			field?.describedBy,
			describedBy,
			error ? `${uid}-error` : undefined,
			hint ? `${uid}-hint` : undefined,
		),
	);

	let input: HTMLInputElement;
	$effect(() => {
		input.setCustomValidity(error ?? "");
	});

	function commit(time: Temporal.PlainTime | undefined) {
		value = time;
		typed = undefined;
		problem = undefined;
	}

	function oninput(event: Event & { currentTarget: HTMLInputElement }) {
		typed = event.currentTarget.value;
	}

	function onchange(event: Event & { currentTarget: HTMLInputElement }) {
		const entered = event.currentTarget.value;
		if (entered.trim() === "") return commit(undefined);
		const time = parseTime(entered, periods);
		value = time && isTimeInRange(time, min, max) ? time : undefined;
		problem = !time
			? "invalid"
			: min && Temporal.PlainTime.compare(time, min) < 0
				? "early"
				: max && Temporal.PlainTime.compare(time, max) > 0
					? "late"
					: undefined;
		typed = problem ? entered : undefined;
	}

	// The list.
	let layer: HTMLElement;
	let list: HTMLElement;
	const slots = $derived(timeSlots(step, min, max));
	let active = $state(0);

	function focusOption() {
		list.querySelectorAll<HTMLElement>('[role="option"]')[active]?.focus();
	}

	function move(index: number) {
		active = Math.min(Math.max(index, 0), slots.length - 1);
		flushSync();
		focusOption();
	}

	/** The listed time at or just before `time`. */
	function nearest(time: Temporal.PlainTime): number {
		const after = slots.findIndex(
			(slot) => Temporal.PlainTime.compare(slot, time) > 0,
		);
		return after === -1 ? slots.length - 1 : Math.max(after - 1, 0);
	}

	/** The listed time at or just before the current time. */
	const currentSlot = $derived(
		nearest(
			now ??
				(timeZone
					? Temporal.Now.plainTimeISO(timeZone)
					: Temporal.Now.plainTimeISO()),
		),
	);

	function ontoggle(event: ToggleEvent) {
		if (event.newState !== "open") return;
		move(value ? nearest(value) : currentSlot);
	}

	function goToNow() {
		move(currentSlot);
	}

	/** The browser's time field changed (it is hidden with JavaScript, but autofill may reach it). */
	function onnativeinput(event: Event & { currentTarget: HTMLInputElement }) {
		const entered = event.currentTarget.value;
		commit(entered ? Temporal.PlainTime.from(entered) : undefined);
	}

	function pick(index: number) {
		commit(slots[index]);
		layer.hidePopover();
		input.focus();
	}

	function onlistkeydown(event: KeyboardEvent) {
		const page = 5;
		const target =
			event.key === "ArrowDown"
				? active + 1
				: event.key === "ArrowUp"
					? active - 1
					: event.key === "PageDown"
						? active + page
						: event.key === "PageUp"
							? active - page
							: event.key === "Home"
								? 0
								: event.key === "End"
									? slots.length - 1
									: undefined;
		if (target !== undefined) {
			event.preventDefault();
			move(target);
		} else if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			pick(active);
		}
	}

	function onoptionclick(event: MouseEvent & { currentTarget: HTMLElement }) {
		pick(Number(event.currentTarget.dataset.index));
	}

	const option = `flex min-h-control cursor-pointer items-center rounded px-2 text-sm pointer-coarse:min-h-touch ${focusRing}`;
</script>

<div class={cn("flex items-center gap-1 noscript:hidden", className)}>
	<input
		bind:this={input}
		id={mounted ? (id ?? field?.id) : undefined}
		type="text"
		value={text}
		autocomplete="off"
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
		popovertarget={`${uid}-list`}
		aria-haspopup="dialog"
		style={`anchor-name: ${anchor};`}
	>
		{#snippet icon()}<Icon name="clock" />{/snippet}
	</IconButton>
</div>
<!-- Without JavaScript: the browser's own time field. With it: hidden, kept in sync, sends the value. -->
<input
	type="time"
	id={mounted ? undefined : (id ?? field?.id)}
	{name}
	value={iso(value)}
	min={iso(min) || undefined}
	max={iso(max) || undefined}
	step={step * 60}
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
<p id={`${uid}-hint`} hidden={!hint} class="mt-0.5 text-xs text-muted">
	{hint}
</p>
<div
	bind:this={layer}
	id={`${uid}-list`}
	popover="auto"
	role="dialog"
	aria-label={chooseLabel()}
	class={`${layerFrame} flex-col gap-1.5 [&:popover-open]:flex`}
	style={anchoredBelow(anchor)}
	{ontoggle}
>
	<ul
		bind:this={list}
		role="listbox"
		aria-label={chooseLabel()}
		class="flex max-h-60 flex-col overflow-y-auto"
		onkeydown={onlistkeydown}
	>
		{#each slots as slot, index (slot.toString())}
			{const selected = $derived(value?.equals(slot) ?? false)}
			{const isCurrent = $derived(index === currentSlot)}
			<!-- svelte-ignore a11y_click_events_have_key_events (the list handles the keys) -->
			<li
				role="option"
				data-index={index}
				tabindex={index === active ? 0 : -1}
				aria-selected={selected}
				aria-current={isCurrent ? "time" : undefined}
				class={cn(
					option,
					selected
						? "bg-primary-700 font-semibold text-white hover:bg-primary-800"
						: "text-fg hover:bg-fg/10",
					isCurrent &&
						!selected &&
						"font-semibold text-primary-700 ring-1 ring-primary-700 ring-inset dark:text-primary-400 dark:ring-primary-400",
				)}
				onclick={onoptionclick}
			>
				{format(slot)}
			</li>
		{/each}
	</ul>
	<div class="flex justify-end border-t border-border pt-1.5">
		<button
			type="button"
			class={`inline-flex min-h-control items-center rounded px-2 text-sm font-medium text-primary-700 hover:bg-fg/10 dark:text-primary-400 pointer-coarse:min-h-touch ${focusRing}`}
			onclick={goToNow}
		>
			{nowLabel()}
		</button>
	</div>
</div>
