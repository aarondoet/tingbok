<!--
	Gallery: a time field on the day the clocks go forward in Berlin, showing what 02:30 becomes,
	and a time field with bounds and a 15-minute step.
-->
<script lang="ts">
	import { Temporal } from "../time/index.ts";
	import Field from "./Field.svelte";
	import TimePicker from "./TimePicker.svelte";

	let start = $state<Temporal.PlainTime | undefined>(
		Temporal.PlainTime.from("02:30"),
	);
</script>

<div class="flex max-w-xs flex-col gap-2">
	<Field label="Start">
		<TimePicker
			bind:value={start}
			name="start"
			date={Temporal.PlainDate.from("2026-03-29")}
			timeZone="Europe/Berlin"
		/>
	</Field>
	<Field label="Reminder">
		<TimePicker
			name="reminder"
			step={15}
			min={Temporal.PlainTime.from("08:00")}
			max={Temporal.PlainTime.from("18:00")}
		/>
	</Field>
</div>
