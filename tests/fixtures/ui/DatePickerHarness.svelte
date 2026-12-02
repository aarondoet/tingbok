<!-- Test harness: a date field in a form, with the bound value shown. -->
<script lang="ts">
	import type { Temporal } from "../../../packages/plugin-sdk/src/time/index.ts";
	import DatePicker from "../../../packages/plugin-sdk/src/ui/DatePicker.svelte";
	import Field from "../../../packages/plugin-sdk/src/ui/Field.svelte";

	type Props = {
		value?: Temporal.PlainDate;
		min?: Temporal.PlainDate;
		max?: Temporal.PlainDate;
		today?: Temporal.PlainDate;
	};
	let { value, min, max, today }: Props = $props();

	function onsubmit(event: SubmitEvent) {
		event.preventDefault();
	}
</script>

<form aria-label="Meeting" {onsubmit}>
	<Field label="Date">
		<DatePicker bind:value name="date" {min} {max} {today} />
	</Field>
</form>
<output>{value?.toString() ?? "none"}</output>
