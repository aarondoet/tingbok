<!-- Test harness: a time field in a form, with the bound value shown. -->
<script lang="ts">
	import type { Temporal } from "../../../packages/plugin-sdk/src/time/index.ts";
	import Field from "../../../packages/plugin-sdk/src/ui/Field.svelte";
	import TimePicker from "../../../packages/plugin-sdk/src/ui/TimePicker.svelte";

	type Props = {
		value?: Temporal.PlainTime;
		min?: Temporal.PlainTime;
		max?: Temporal.PlainTime;
		step?: number;
		date?: Temporal.PlainDate;
		timeZone?: string;
	};
	let { value, min, max, step, date, timeZone }: Props = $props();

	function onsubmit(event: SubmitEvent) {
		event.preventDefault();
	}
</script>

<form aria-label="Meeting" {onsubmit}>
	<Field label="Time">
		<TimePicker bind:value name="time" {min} {max} {step} {date} {timeZone} />
	</Field>
</form>
<output>{value?.toString() ?? "none"}</output>
