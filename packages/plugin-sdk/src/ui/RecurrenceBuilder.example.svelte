<!-- Gallery: the recurrence builder, starting from a weekly repeat on a Monday at 18:30. -->
<script lang="ts">
	import { newRecurrenceForm } from "../recurrence/index.ts";
	import { Temporal } from "../time/index.ts";
	import RecurrenceBuilder from "./RecurrenceBuilder.svelte";

	let form = $state(
		newRecurrenceForm({
			date: Temporal.PlainDate.from("2027-01-04"),
			time: "18:30",
		}),
	);
</script>

<RecurrenceBuilder bind:form />
