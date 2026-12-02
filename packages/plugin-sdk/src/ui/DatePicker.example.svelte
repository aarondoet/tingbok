<!-- Gallery: a date field with bounds, and an empty one. -->
<script lang="ts">
	import { Temporal } from "../time/index.ts";
	import DatePicker from "./DatePicker.svelte";
	import Field from "./Field.svelte";

	let date = $state<Temporal.PlainDate | undefined>(
		Temporal.PlainDate.from("2026-12-24"),
	);
	const today = Temporal.PlainDate.from("2026-12-02");
</script>

<div class="flex max-w-xs flex-col gap-2">
	<Field label="Meeting date" hint="December 2026 only">
		<DatePicker
			bind:value={date}
			name="date"
			{today}
			min={Temporal.PlainDate.from("2026-12-01")}
			max={Temporal.PlainDate.from("2026-12-31")}
		/>
	</Field>
	<Field label="Due date">
		<DatePicker name="due" {today} />
	</Field>
</div>
