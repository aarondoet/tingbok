<script lang="ts">
	import { Temporal } from "#lib/time/temporal.ts";
	import { echoTemporal } from "./temporal.remote.ts";

	// DST edges in Europe/Berlin: 2026-03-29 02:30 does not exist; 2026-10-25 02:30 occurs twice.
	const result = echoTemporal({
		instant: Temporal.Instant.from("2026-10-25T00:30:00Z"),
		plainDate: Temporal.PlainDate.from("2026-03-29"),
		plainDateTime: Temporal.PlainDateTime.from("2026-03-29T02:30"),
		duration: Temporal.Duration.from("PT1H"),
	});

	const describe = (value: unknown) =>
		value instanceof Object && "toString" in value
			? `${value.constructor.name} ${value.toString()}`
			: String(value);
</script>

<main>
	<dl>
		{#each Object.entries(await result) as [key, value] (key)}
			<dt>{key}</dt>
			<dd data-key={key}>{describe(value)}</dd>
		{/each}
	</dl>
</main>
