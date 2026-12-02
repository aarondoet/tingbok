<!--
	A time field: people type the time in the locale's form (`14:30`, `2:30 PM`; also `1430`, `9`)
	or pick it from a list of times every `step` minutes (default 30). `value` is a
	`Temporal.PlainTime` (bindable), a wall-clock time; `min` and `max` bound it. With `name`, a
	hidden input sends `HH:MM` with the form. Rendered on the server and without JavaScript, the
	field is a plain text field taking `HH:MM` under `name`; the list needs JavaScript.
	With `date` and `timeZone` (the zone the server resolved), it explains a time that the clocks
	skip that day (and what it becomes) or that occurs twice (the first counts); the value stays
	as typed. Inside a `Field` it takes the field's id, description, invalid and required state.
-->
<script lang="ts">
	import { flushSync, onMount } from "svelte";
	import ambiguousMessage from "virtual:i18n/m/ui_time_picker_ambiguous";
	import chooseLabel from "virtual:i18n/m/ui_time_picker_choose";
	import gapMessage from "virtual:i18n/m/ui_time_picker_gap";
	import invalidMessage from "virtual:i18n/m/ui_time_picker_invalid";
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
	const text = $derived(typed ?? (mounted ? format(value) : iso(value)));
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

	function ontoggle(event: ToggleEvent) {
		if (event.newState !== "open") return;
		move(value ? nearest(value) : 0);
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

<div class={cn("flex items-center gap-1", className)}>
	<input
		bind:this={input}
		id={id ?? field?.id}
		type="text"
		name={mounted ? undefined : name}
		value={text}
		pattern={mounted ? undefined : "\\d{2}:\\d{2}"}
		autocomplete="off"
		required={required ?? field?.required}
		{disabled}
		aria-invalid={field?.invalid || error !== undefined || undefined}
		aria-describedby={joinIds(
			field?.describedBy,
			describedBy,
			error ? `${uid}-error` : undefined,
			hint ? `${uid}-hint` : undefined,
		)}
		class={`${controlFrame} min-w-0 flex-1`}
		{oninput}
		{onchange}
	/>
	<IconButton
		label={chooseLabel()}
		hidden={!mounted}
		{disabled}
		popovertarget={`${uid}-list`}
		aria-haspopup="dialog"
		style={`anchor-name: ${anchor};`}
	>
		{#snippet icon()}<Icon name="clock" />{/snippet}
	</IconButton>
</div>
{#if name}<input
		type="hidden"
		{name}
		value={iso(value)}
		disabled={!mounted}
	/>{/if}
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
	class={`${layerFrame} max-h-64 overflow-y-auto`}
	style={anchoredBelow(anchor)}
	{ontoggle}
>
	<ul
		bind:this={list}
		role="listbox"
		aria-label={chooseLabel()}
		class="flex flex-col"
		onkeydown={onlistkeydown}
	>
		{#each slots as slot, index (slot.toString())}
			<!-- svelte-ignore a11y_click_events_have_key_events (the list handles the keys) -->
			<li
				role="option"
				data-index={index}
				tabindex={index === active ? 0 : -1}
				aria-selected={value?.equals(slot) ?? false}
				class={cn(
					option,
					value?.equals(slot)
						? "bg-primary-700 font-semibold text-white hover:bg-primary-800"
						: "text-fg hover:bg-fg/10",
				)}
				onclick={onoptionclick}
			>
				{format(slot)}
			</li>
		{/each}
	</ul>
</div>
